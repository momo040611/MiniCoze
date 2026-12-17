import { Injectable, Logger } from '@nestjs/common';
import type {
  ChatMessage,
  KnowledgeImageRef,
  KnowledgeRetrievalSummary,
  RuntimeKnowledgeBinding,
} from '../../../shared/types/agent';
import type { RuntimeContext } from '../../../shared/types/runtime';
import { collectKnowledgeImageRefs } from '../../knowledge/retrieval/knowledge-image-ref.util';
import {
  RetrievalService,
  type RetrievedChunk,
} from '../../knowledge/retrieval/retrieval.service';

const DEFAULT_TOP_K = 4;
const DEFAULT_MIN_SCORE = 0.3;
const MAX_TOTAL_CHUNKS = 8;

export interface KnowledgeRetrievalResult {
  message: ChatMessage | null;
  summary: KnowledgeRetrievalSummary;
  /** 照片知识库命中的本地图片，供图生图工具优先取用。 */
  imageRefs: KnowledgeImageRef[];
}

@Injectable()
export class RuntimeKnowledgeService {
  private readonly logger = new Logger(RuntimeKnowledgeService.name);

  constructor(private readonly retrievalService: RetrievalService) {}

  /**
   * 检索知识并返回注入用的 system 消息 + 检索元数据。
   * summary 供 knowledge.status 事件展示真实的知识库名与召回条数。
   */
  async buildKnowledgeSystemMessage(input: {
    context: RuntimeContext;
    query: string;
  }): Promise<KnowledgeRetrievalResult> {
    const bindings = (input.context.agentConfig.knowledgeBindings ?? []).filter(
      (binding) => binding.enabled,
    );

    if (!bindings.length || !input.query.trim()) {
      return {
        message: null,
        summary: { bound: bindings.length > 0, bindings: [], totalChunks: 0 },
        imageRefs: [],
      };
    }

    const chunkGroups = await Promise.all(
      bindings.map(async (binding) => {
        const chunks = await this.retrieveBindingChunks(
          input.context,
          binding,
          input.query,
        );
        return { binding, chunks };
      }),
    );
    const chunks = this.mergeChunks(chunkGroups.flatMap((g) => g.chunks));

    const summary: KnowledgeRetrievalSummary = {
      bound: true,
      bindings: chunkGroups.map((group) => ({
        knowledgeBaseId: group.binding.knowledgeBaseId,
        knowledgeBaseName: group.binding.knowledgeBaseName,
        retrievedCount: group.chunks.length,
      })),
      totalChunks: chunks.length,
    };

    const imageRefs = collectKnowledgeImageRefs(chunks);

    return {
      message: chunks.length
        ? {
            role: 'system',
            content: this.formatKnowledgePrompt(
              chunks,
              imageRefs,
              input.context.agentConfig.tools ?? [],
            ),
          }
        : null,
      summary,
      imageRefs,
    };
  }

  private async retrieveBindingChunks(
    context: RuntimeContext,
    binding: RuntimeKnowledgeBinding,
    query: string,
  ): Promise<RetrievedChunk[]> {
    try {
      return await this.retrievalService.search(context.userId, {
        knowledgeBaseIds: [binding.knowledgeBaseId],
        query,
        topK: binding.config?.topK ?? DEFAULT_TOP_K,
        minScore: binding.config?.minScore ?? DEFAULT_MIN_SCORE,
      });
    } catch (error) {
      this.logger.warn(
        `Knowledge retrieval skipped for binding ${binding.bindingId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return [];
    }
  }

  private mergeChunks(chunks: RetrievedChunk[]): RetrievedChunk[] {
    const chunkMap = new Map<string, RetrievedChunk>();

    for (const chunk of chunks) {
      const existing = chunkMap.get(chunk.chunkId);
      if (!existing || chunk.score > existing.score) {
        chunkMap.set(chunk.chunkId, chunk);
      }
    }

    return Array.from(chunkMap.values())
      .sort((left, right) => right.score - left.score)
      .slice(0, MAX_TOTAL_CHUNKS);
  }

  private formatKnowledgePrompt(
    chunks: RetrievedChunk[],
    imageRefs: KnowledgeImageRef[],
    tools: Array<{ function?: { name?: string } }>,
  ): string {
    const sections = chunks.map((chunk, index) => {
      const score = Number.isFinite(chunk.score) ? chunk.score.toFixed(3) : '0';

      return [
        `[${index + 1}] knowledgeBase=${chunk.knowledgeBaseId} document=${chunk.documentName} chunk=${chunk.index} score=${score}`,
        chunk.content,
      ].join('\n');
    });

    const head = [
      'Use the following retrieved knowledge snippets when they are relevant to the user request.',
      'If the snippets are not relevant, ignore them instead of forcing an answer.',
    ];

    // 照片知识库：仅在 Agent 确实绑定了生图工具时，才把图片引用暴露给模型，
    // 避免给没有生图能力的 Agent 注入误导性的工具调用提示。
    const hasImageTool = tools.some((tool) =>
      tool.function?.name?.includes('text_to_image'),
    );
    if (imageRefs.length > 0 && hasImageTool) {
      head.push('', 'Available reference images from the photo knowledge base:');
      for (const ref of imageRefs) {
        head.push(
          `- imageFileId=${ref.fileId} name=${ref.documentName} score=${ref.score.toFixed(3)}`,
        );
      }
      head.push(
        'When the user asks to draw an image, pass the best-matching imageFileId to image_generation__text_to_image instead of an external URL.',
      );
    }

    return [...head, '', ...sections].join('\n');
  }
}
