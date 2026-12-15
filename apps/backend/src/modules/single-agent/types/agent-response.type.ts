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
  // 用户在设置页配置的工作区模型引用；为空时回退到工作区默认模型 / 内置 DeepSeek。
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
