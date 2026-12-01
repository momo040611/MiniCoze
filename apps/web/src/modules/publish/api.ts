// 发布模块本地 API — 从 api/publish 统一导出 + 公开分享 API
// 所有类型和函数均在 api/publish/index.ts 中维护

export {
  // 通用
  type AgentItem,
  type WorkflowItem,
  // Agent 发布
  type PublishCheckItem,
  type PublishCheckResponse,
  type PublishAgentResponse,
  type OfflineAgentResponse,
  type AgentVersionItem,
  type PublishRecordItem,
  type RollbackAgentResponse,
  // 渠道
  type PublishChannelType,
  type WebPublishChannelConfig,
  type ApiPublishChannelConfig,
  type PublishChannelConfig,
  type PublishChannelResponse,
  type RotateApiKeyResponse,
  type UpdateChannelConfigPayload,
  // 工作流发布
  type WorkflowVersionItem,
  type PublishWorkflowResponse,
  // 函数
  getAgentList,
  checkAgent,
  publishAgent,
  offlineAgent,
  getAgentVersions,
  getAgentRecords,
  rollbackAgent,
  listAgentChannels,
  rotateApiKey,
  updateAgentChannel,
  enableAgentChannel,
  disableAgentChannel,
  getWorkflowList,
  publishWorkflow,
  getWorkflowVersions,
} from '../../api/publish/index';

// ==================== 公开分享 API（无需登录） ====================

import { http, type ApiEnvelope, API_BASE_URL } from '../../api/http';
import type { RuntimeEvent } from '../../api/agent-runtime';
import type { UploadedFileAsset } from '../../api/files';

/** 公开智能体信息（对应后端 GET /public/agents/:slug） */
export interface PublicAgentInfo {
  name: string;
  description: string | null;
  avatarUrl: string | null;
  openingMessage: string | null;
  // 编排模式与开场问题：随发布版本快照返回，可选以兼容旧后端。
  mode?: string;
  openingQuestions?: string[];
  openingQuestionsEnabled?: boolean;
}

/** 通过 slug 获取公开智能体信息（无需登录） */
export async function getPublicAgent(slug: string): Promise<PublicAgentInfo> {
  const res = await http.get<ApiEnvelope<PublicAgentInfo>>(
    `public/agents/${slug}`,
    { auth: false },
  );
  return res.data;
}

export async function uploadPublicChatAttachment(slug: string, file: File) {
  const formData = new FormData();
  formData.append('file', file);

  const res = await http.request<ApiEnvelope<UploadedFileAsset>>(
    `public/agents/${slug}/files/upload`,
    {
      method: 'POST',
      body: formData,
      auth: false,
    },
  );

  return res.data;
}

/** 公开聊天 SSE 流 — 对应后端 POST /public/agents/:slug/chat/stream */
export async function runPublicAgentStream(
  params: {
    slug: string;
    message: string;
    conversationId?: string;
    visitorId?: string;
    attachments?: Array<{
      fileId: string;
      name?: string;
      mimeType?: string;
      size?: number;
    }>;
  },
  callbacks: {
    onEvent: (event: RuntimeEvent) => void;
    onError: (error: Error) => void;
  },
): Promise<AbortController> {
  const controller = new AbortController();
  const url = `${API_BASE_URL.replace(/\/$/, '')}/public/agents/${params.slug}/chat/stream`;

  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: params.message,
      conversationId: params.conversationId,
      visitorId: params.visitorId,
      attachments: params.attachments,
    }),
    signal: controller.signal,
  })
    .then(async (response) => {
      if (!response.ok) {
        const errorText = await response.text().catch(() => response.statusText);
        callbacks.onError(new Error(`请求失败: ${response.status} ${errorText}`));
        return;
      }

      const reader = response.body?.getReader();
      if (!reader) {
        callbacks.onError(new Error('无法读取响应流'));
        return;
      }

      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        let currentData = '';

        for (const line of lines) {
          const trimmed = line.trim();

          if (trimmed === '') {
            if (currentData) {
              try {
                const event = JSON.parse(currentData) as RuntimeEvent;
                callbacks.onEvent(event);
              } catch {
                // skip unparseable data
              }
            }
            currentData = '';
            continue;
          }

          if (trimmed.startsWith('data:')) {
            const dataContent = trimmed.slice(5);
            currentData = currentData ? currentData + '\n' + dataContent : dataContent;
          }
        }
      }
    })
    .catch((err) => {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      callbacks.onError(err instanceof Error ? err : new Error('网络请求失败'));
    });

  return controller;
}
