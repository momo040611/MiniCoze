export type AgentMode = 'chat' | 'single' | 'multi';

export interface AgentDetailData {
  id: string;
  name: string;
  avatar: string;
  description: string;
  mode: AgentMode;
  persona: string;
  orchestration: string;
  model: string;
  /** 用户在设置页配置的工作区模型引用；null 表示系统默认（内置 DeepSeek）。 */
  workspaceModelId: string | null;
  temperature: number;
  openingMessage: string;
  contextLimit: number;
  status: string;
  publishedAt?: string;
}

export type AgentVariableType = 'text' | 'number' | 'boolean';

export interface AgentVariableConfig {
  name: string;
  type: AgentVariableType;
  defaultValue: string;
  scope?: string;
  description?: string;
}

export interface PlannerConfig {
  selectedModel: string;
  knowledgeEnabled: boolean;
  autoInvoke: boolean;
  plugins: string[];
  workflows: string[];
  fileBoxEnabled: boolean;
  longMemoryEnabled: boolean;
  variables: AgentVariableConfig[];
  databases: string[];
}

export interface FlowConfig {
  nodes: Array<{ id: string; type: string; x: number; y: number }>;
  workflows: string[];
  variables: AgentVariableConfig[];
  databases: string[];
}

/** 对已有 Agent 的引用（order 从 0 起、连续）。与后端 SubAgentRef 对齐。 */
export interface SubAgentRef {
  agentId: string;
  order: number;
  alias?: string;
}

export type SessionScope = 'isolated' | 'shared';
export type OnEmptyOutput = 'skip' | 'fail';

export interface MultiConfig {
  /** 新格式：agentId 引用 + 顺序；旧数据 {id,name} 会在读取时迁移。 */
  subAgents: SubAgentRef[];
  /** 会话策略，默认 isolated。 */
  sessionScope: SessionScope;
  /** 子 Agent 空输出策略，默认 skip。 */
  onEmptyOutput: OnEmptyOutput;
  /** 单段上游输出注入上限，默认 8000。 */
  maxUpstreamChars: number;
  plugins: string[];
  workflows: string[];
  triggers: string[];
  variables: AgentVariableConfig[];
  databases: string[];
  longMemoryEnabled: boolean;
}

export interface OpeningConfig {
  openingMessage: string;
  openingQuestions: string[];
  openingQuestionsEnabled: boolean;
}

export interface OrchestrationConfig {
  planner?: PlannerConfig;
  flow?: FlowConfig;
  multi?: MultiConfig;
  opening?: OpeningConfig;
}
