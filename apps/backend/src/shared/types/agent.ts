// ── 消息相关 ──
export type MessageRole = 'system' | 'user' | 'assistant' | 'tool';

export interface ChatMessage {
  role: MessageRole;
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
}

// ── 工具相关 ──
export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface ToolResult {
  toolCallId: string;
  output: string;
  metadata?: RuntimeToolMetadata;
  maskedArgs?: unknown;
  maskedOutput?: unknown;
  maskedError?: string;
}

export interface RuntimeToolMetadata {
  toolKind?: 'plugin' | 'workflow';
  pluginId?: string;
  pluginCode?: string;
  toolCode?: string;
  workflowId?: string;
  workflowVersionId?: string;
  workflowBindingId?: string;
  workflowName?: string;
}

export interface RuntimeKnowledgeBindingConfig {
  topK?: number;
  minScore?: number;
}

export interface RuntimeKnowledgeBinding {
  bindingId: string;
  knowledgeBaseId: string;
  enabled: boolean;
  config?: RuntimeKnowledgeBindingConfig | null;
  // 知识库名称：用于 knowledge.status 事件的真实展示（无名称时前端回退显示 ID）。
  knowledgeBaseName?: string;
}

// 检索结果元数据：knowledge.status 事件的数据源。
export interface KnowledgeRetrievalSummary {
  bound: boolean;
  bindings: Array<{
    knowledgeBaseId: string;
    knowledgeBaseName?: string;
    retrievedCount: number;
  }>;
  totalChunks: number;
}

// 照片知识库命中的本地图片引用：供图生图工具优先取用参考图。
export interface KnowledgeImageRef {
  fileId: string;
  documentId: string;
  documentName: string;
  score: number;
}

// 本次运行生成的图片：随 assistant 消息落库，供返回查看历史时回显。
export interface GeneratedImageRef {
  fileId: string;
  url: string;
  prompt?: string;
  model?: string;
}

export interface RuntimeAttachment {
  fileId: string;
  name?: string;
  mimeType?: string;
  size?: number;
}

// ── Agent 变量 ──
export type AgentVariableType = 'text' | 'number' | 'boolean';

export interface AgentVariableDefinition {
  id?: string;
  name: string;
  type?: AgentVariableType | string;
  defaultValue?: string | null;
  scope?: string | null;
  description?: string | null;
}

// ── 多 Agent 编排（引用式子 Agent）──

/** 与前端 AgentMode 对齐；运行时据此分派执行策略。 */
export type AgentMode = 'chat' | 'single' | 'multi';

/**
 * 子 Agent 会话作用域。
 * - isolated：子 Agent 用派生 conversationId，不加载主控历史，只接收显式注入的上游输出。
 * - shared：子 Agent 沿用主控 conversationId，读取完整历史，输出带 agentId 标记。
 */
export type SessionScope = 'isolated' | 'shared';

/** 对已有 Agent 的引用（order 从 0 起，必须连续且不重复）。 */
export interface SubAgentRef {
  agentId: string;
  order: number;
  alias?: string;
}

/** 子 Agent 空输出时的处理策略。 */
export type OnEmptyOutput = 'skip' | 'fail';

/** 结构化编排配置：由 Agent.orchestration（JSON 字符串）解析而来。 */
export interface MultiOrchestration {
  subAgents: SubAgentRef[];
  sessionScope: SessionScope;
  onEmptyOutput: OnEmptyOutput;
  maxUpstreamChars: number;
}

/** 单个子 Agent 的最终输出载荷，注入下游时格式由 buildUpstreamMessage 统一构造。 */
export interface UpstreamPayload {
  agentId: string;
  alias?: string;
  order: number;
  content: string;
  /** content 是否因超过 maxUpstreamChars 被截断。 */
  truncated: boolean;
}

// 默认编排值：字段缺失/旧数据时回落，保证运行时行为可预测。
export const DEFAULT_MULTI_ORCHESTRATION: MultiOrchestration = {
  subAgents: [],
  sessionScope: 'isolated',
  onEmptyOutput: 'skip',
  maxUpstreamChars: 8000,
};

// ── Agent 配置 ──
export interface AgentConfig {
  id: string;
  // workspaceId 用于运行时查找工作区默认模型和校验模型归属。
  workspaceId: string;
  name: string;
  systemPrompt: string;
  model: string;
  // workspaceModelId 是新模型管理链路；为空时继续使用 model 字符串。
  workspaceModelId?: string | null;
  temperature: number;
  maxTokens: number;
  contextLimit: number;
  tools: ToolDefinition[];
  knowledgeBindings?: RuntimeKnowledgeBinding[];
  // 运行模式与结构化编排；仅 multi 模式且配置有效时编排非空。
  mode?: AgentMode;
  orchestration?: MultiOrchestration | null;
  // Agent 级变量定义，运行时替换 systemPrompt 中的 {{变量名}} 占位符。
  variables?: AgentVariableDefinition[];
  // 长期记忆开关：关闭时仅按 contextLimit 截断历史，不生成/注入摘要。
  longMemoryEnabled?: boolean;
}

// ── 流式事件 ──
export type StreamEvent =
  | { type: 'text_delta'; content: string }
  | { type: 'tool_calls'; toolCalls: ToolCall[] }
  | { type: 'tool_result'; toolCallId: string; output: string }
  | { type: 'done'; messageId: string; conversationId: string }
  | { type: 'error'; message: string };

// ── 调用参数 ──
export interface AgentInvokeInput {
  agentId: string;
  message: string;
  conversationId?: string;
}

export interface AgentInvokeResult {
  messageId: string;
  conversationId: string;
  content: string;
}

// ---- Agent Runtime ----
export type RuntimeRunStatus =
  | 'created'
  | 'in_progress'
  | 'completed'
  | 'failed'
  | 'canceled';

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export type KnowledgeBoundStatus =
  | { bound: false }
  | { bound: true; knowledgeName: string; retrievedCount?: number };

export type RuntimeEvent =
  | { type: 'run.created'; runId: string; conversationId: string }
  | { type: 'run.in_progress'; runId: string }
  | { type: 'message.delta'; runId: string; messageId: string; content: string }
  | {
      type: 'message.completed';
      runId: string;
      messageId: string;
      content: string;
    }
  | ({
      type: 'tool.call.created';
      runId: string;
      toolCallId: string;
      name: string;
      args: unknown;
    } & RuntimeToolMetadata)
  | ({
      type: 'tool.call.completed';
      runId: string;
      toolCallId: string;
      name: string;
      result: unknown;
      error?: string;
    } & RuntimeToolMetadata)
  | ({
      type: 'tool.call.failed';
      runId: string;
      toolCallId: string;
      name: string;
      error: string;
    } & RuntimeToolMetadata)
  | {
      type: 'knowledge.status';
      runId: string;
      knowledge: KnowledgeBoundStatus;
    }
  | {
      type: 'sub_agent.started';
      runId: string;
      agentId: string;
      name: string;
      order: number;
      total: number;
    }
  | {
      type: 'sub_agent.completed';
      runId: string;
      agentId: string;
      name: string;
      order: number;
      content: string;
      truncated: boolean;
    }
  | {
      type: 'sub_agent.failed';
      runId: string;
      agentId: string;
      name: string;
      order: number;
      error: string;
    }
  | {
      type: 'sub_agent.skipped';
      runId: string;
      agentId: string;
      name: string;
      order: number;
      reason: string;
    }
  | { type: 'run.completed'; runId: string; usage?: TokenUsage }
  | { type: 'run.canceled'; runId: string }
  | { type: 'run.failed'; runId: string; error: string }
  | { type: 'stream.done'; runId: string };

export type RuntimeRunSource = 'CHAT' | 'PUBLIC' | 'API';

export interface RunAgentCommand {
  agentId: string;
  userId: string;
  message: string;
  // 运行来源：CHAT=登录聊天 / PUBLIC=公开分享页 / API=OpenAPI Key 调用，用于运行记录统计。
  source?: RuntimeRunSource;
  // 外部传入的取消信号（例如 SSE 连接断开时由调用方 abort）。
  signal?: AbortSignal;
  conversationId?: string;
  publicAccess?: {
    conversationIdPrefix: string;
  };
  preview?: boolean;
  model?: string;
  // 预览运行可临时指定数据库模型，不一定要先保存到 Agent。
  workspaceModelId?: string;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  tools?: ToolDefinition[];
  knowledgeBaseId?: string;
  attachments?: RuntimeAttachment[];
  publishedSnapshot?: {
    agent: {
      id: string;
      workspaceId: string;
      name: string;
      systemPrompt: string;
      model: string;
      workspaceModelId?: string | null;
      temperature: number;
      contextLimit: number;
      // 编排模式与原始 JSON（发布快照已固化）；运行时据此解析出结构化编排。
      mode?: string;
      orchestration?: string;
    };
    tools?: ToolDefinition[];
    knowledgeBindings?: RuntimeKnowledgeBinding[];
    variables?: AgentVariableDefinition[];
  };
}
