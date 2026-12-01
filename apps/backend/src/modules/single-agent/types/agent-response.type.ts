import { AgentStatus } from '@prisma/client';

export interface AgentPluginBindingSummary {
  bindingId: string;
  pluginId: string;
  code: string;
  name: string;
  type: 'BUILTIN' | 'HTTP';
  status: 'ACTIVE' | 'DISABLED';
  autoInvoke: boolean;
  sortOrder: number;
}

export interface AgentResponse {
  id: string;
  workspaceId: string;
  creatorId: string;
  name: string;
  description: string | null;
  avatarUrl: string | null;
  systemPrompt: string;
  model: string;
  // 可选的新模型引用。前端未接入设置页前，可以为空并继续使用 model 字符串。
  workspaceModelId: string | null;
  temperature: number;
  openingMessage: string | null;
  contextLimit: number;
  // 编排模式与配置：由前端序列化写入，后端原样存储并透传。
  mode: string;
  orchestration: string;
  status: AgentStatus;
  plugins?: AgentPluginBindingSummary[];
  createdAt: string;
  updatedAt: string;
}
