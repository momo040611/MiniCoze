import { KnowledgeBaseType } from '@prisma/client';
import type { KnowledgeImageRef } from '../../../shared/types/agent';
import type { RetrievedChunk } from './retrieval.service';

/**
 * 从检索片段中提取照片知识库命中的本地图片引用。
 * 同一 fileId 可能命中多个 chunk，按分数保留最相关的一条。
 *
 * 供「启动前强制检索注入」与「LLM 主动 knowledge_search」两条通路共用，
 * 保证两处对图片引用的判定口径一致。
 */
export function collectKnowledgeImageRefs(
  chunks: RetrievedChunk[],
): KnowledgeImageRef[] {
  const byFileId = new Map<string, KnowledgeImageRef>();
  for (const chunk of chunks) {
    if (
      chunk.kbType !== KnowledgeBaseType.IMAGE ||
      !chunk.fileId ||
      !chunk.documentId
    ) {
      continue;
    }
    const existing = byFileId.get(chunk.fileId);
    if (existing && existing.score >= chunk.score) continue;
    byFileId.set(chunk.fileId, {
      fileId: chunk.fileId,
      documentId: chunk.documentId,
      documentName: chunk.documentName,
      score: chunk.score,
    });
  }
  return Array.from(byFileId.values()).sort((a, b) => b.score - a.score);
}

/** 合并两组图片引用，按 fileId 去重保留最高分，按分数降序。 */
export function mergeKnowledgeImageRefs(
  groups: Array<KnowledgeImageRef[] | undefined>,
): KnowledgeImageRef[] {
  const byFileId = new Map<string, KnowledgeImageRef>();
  for (const refs of groups) {
    for (const ref of refs ?? []) {
      const prev = byFileId.get(ref.fileId);
      if (!prev || ref.score > prev.score) byFileId.set(ref.fileId, ref);
    }
  }
  return Array.from(byFileId.values()).sort((a, b) => b.score - a.score);
}
