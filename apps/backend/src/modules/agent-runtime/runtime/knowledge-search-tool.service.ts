import { HttpStatus, Injectable } from '@nestjs/common';
import { KnowledgeBaseType } from '@prisma/client';
import { ErrorCode } from '../../../common/constants/error-code';
import { BusinessException } from '../../../common/exceptions/business.exception';
import type { ToolCall, ToolResult } from '../../../shared/types/agent';
import type { RuntimeContext } from '../../../shared/types/runtime';
import {
  collectKnowledgeImageRefs,
  mergeKnowledgeImageRefs,
} from '../../knowledge/retrieval/knowledge-image-ref.util';
import { isKnowledgeSearchToolName } from '../../knowledge/retrieval/knowledge-search-tool.util';
import {
  RetrievalService,
  type RetrievedChunk,
} from '../../knowledge/retrieval/retrieval.service';

const DEFAULT_TOP_K = 5;
const MAX_TOP_K = 20;
const DEFAULT_MIN_SCORE = 0.3;

/**
 * runtime 原生的知识库检索工具执行器。
 *
 * 与「启动前强制检索一次并注入 system message」并存的第二条通路：
 * 本工具让 LLM 在生成过程中自主决定检索词、检索次数，实现 Agentic RAG。
 * 检索命中的图片 fileId 会回写 context.knowledgeImageRefs，
 * 后续 text_to_image 工具即使没显式传参也能兜底取到参考图。
 */
@Injectable()
export class KnowledgeSearchToolService {
  constructor(private readonly retrievalService: RetrievalService) {}

  supports(functionName: string): boolean {
    return isKnowledgeSearchToolName(functionName);
  }

  async execute(input: {
    toolCall: ToolCall;
    context: RuntimeContext;
  }): Promise<ToolResult> {
    const args = this.parseArguments(input.toolCall.function.arguments);
    const query = typeof args.query === 'string' ? args.query.trim() : '';
    if (!query) {
      throw new BusinessException(
        'knowledge_search 缺少 query 参数',
        ErrorCode.BadRequest,
        HttpStatus.BAD_REQUEST,
      );
    }

    const bindings = (input.context.agentConfig.knowledgeBindings ?? []).filter(
      (binding) => binding.enabled,
    );
    if (bindings.length === 0) {
      throw new BusinessException(
        '当前 Agent 未绑定任何启用的知识库',
        ErrorCode.BusinessError,
        HttpStatus.BAD_REQUEST,
      );
    }

    // 越权校验：显式指定的 KB 必须在本 Agent 已启用绑定内。
    const requestedKbId =
      typeof args.knowledgeBaseId === 'string'
        ? args.knowledgeBaseId.trim()
        : '';
    // LLM 往往照着工具描述里列出的「知识库名称」填这个参数，而非内部 ID。
    // 两者都接受，避免名称被误判为越权。
    const targets = requestedKbId
      ? bindings.filter(
          (b) =>
            b.knowledgeBaseId === requestedKbId ||
            b.knowledgeBaseName === requestedKbId,
        )
      : bindings;
    if (requestedKbId && targets.length === 0) {
      throw new BusinessException(
        `知识库未绑定或未启用: ${requestedKbId}`,
        ErrorCode.Forbidden,
        HttpStatus.FORBIDDEN,
      );
    }

    const topK = this.normalizeTopK(args.topK, DEFAULT_TOP_K);
    const groups = await Promise.all(
      targets.map((binding) =>
        this.retrievalService
          .search(input.context.userId, {
            knowledgeBaseIds: [binding.knowledgeBaseId],
            query,
            topK: binding.config?.topK ?? topK,
            minScore: binding.config?.minScore ?? DEFAULT_MIN_SCORE,
          })
          .catch(() => [] as RetrievedChunk[]),
      ),
    );
    const chunks = this.mergeChunks(groups.flat(), topK);

    // 回写图片引用：让后续生图工具能拿到本次检索命中的本地参考图。
    const imageRefs = collectKnowledgeImageRefs(chunks);
    if (imageRefs.length > 0) {
      input.context.knowledgeImageRefs = mergeKnowledgeImageRefs([
        input.context.knowledgeImageRefs,
        imageRefs,
      ]);
    }

    const results = chunks.map((chunk) => ({
      knowledgeBaseId: chunk.knowledgeBaseId,
      document: chunk.documentName,
      score: Number.isFinite(chunk.score)
        ? Number(chunk.score.toFixed(3))
        : chunk.score,
      content: chunk.content,
      ...(chunk.kbType === KnowledgeBaseType.IMAGE && chunk.fileId
        ? { imageFileId: chunk.fileId }
        : {}),
    }));

    return {
      toolCallId: input.toolCall.id,
      output: JSON.stringify({
        query,
        retrievedCount: results.length,
        results,
      }),
    };
  }

  private parseArguments(raw: string): Record<string, unknown> {
    try {
      if (!raw || !raw.trim()) return {};
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return {};
    } catch {
      return {};
    }
  }

  private normalizeTopK(value: unknown, fallback: number): number {
    const num = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(Math.max(Math.round(num), 1), MAX_TOP_K);
  }

  /** 跨知识库去重（按 chunkId 保留最高分），按分数降序截断。 */
  private mergeChunks(chunks: RetrievedChunk[], limit: number): RetrievedChunk[] {
    const byId = new Map<string, RetrievedChunk>();
    for (const chunk of chunks) {
      const existing = byId.get(chunk.chunkId);
      if (!existing || chunk.score > existing.score) {
        byId.set(chunk.chunkId, chunk);
      }
    }
    return Array.from(byId.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

}
