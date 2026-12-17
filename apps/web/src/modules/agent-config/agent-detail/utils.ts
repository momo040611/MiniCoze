import type {
  AgentVariableConfig,
  AgentVariableType,
  OrchestrationConfig,
  PlannerConfig,
  FlowConfig,
  MultiConfig,
  OpeningConfig,
  SubAgentRef,
} from './types';
import { DEFAULT_AGENT_MODEL } from '../../../api/agent-config/model-options';

export function parseOrchestration(raw: string): OrchestrationConfig {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed as OrchestrationConfig;
  } catch {
    // ignore
  }
  return {};
}

export function serializeOrchestration(config: OrchestrationConfig): string {
  const cleaned: Record<string, unknown> = {};
  if (config.planner) cleaned.planner = config.planner;
  if (config.flow) cleaned.flow = config.flow;
  if (config.multi) cleaned.multi = config.multi;
  if (config.opening && (config.opening.openingMessage || config.opening.openingQuestions?.length || config.opening.openingQuestionsEnabled)) cleaned.opening = config.opening;
  return Object.keys(cleaned).length > 0 ? JSON.stringify(cleaned) : '';
}

export function defaultPlannerConfig(): PlannerConfig {
  return {
    selectedModel: DEFAULT_AGENT_MODEL,
    knowledgeEnabled: true,
    autoInvoke: true,
    plugins: [],
    workflows: [],
    fileBoxEnabled: false,
    longMemoryEnabled: false,
    variables: [],
    databases: [],
  };
}

export function defaultFlowConfig(): FlowConfig {
  return { nodes: [], workflows: [], variables: [], databases: [] };
}

export function defaultMultiConfig(): MultiConfig {
  return {
    subAgents: [],
    sessionScope: 'isolated',
    onEmptyOutput: 'skip',
    maxUpstreamChars: 8000,
    plugins: [],
    workflows: [],
    triggers: [],
    variables: [],
    databases: [],
    longMemoryEnabled: false,
  };
}

const VALID_VARIABLE_TYPES: AgentVariableType[] = ['text', 'number', 'boolean'];

/**
 * 规整变量配置：兼容旧 string[]（变量名）与对象数组，去重、过滤空名、补全字段。
 */
export function normalizeVariables(raw: unknown): AgentVariableConfig[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: AgentVariableConfig[] = [];
  for (const item of raw) {
    let variable: AgentVariableConfig | null = null;
    if (typeof item === 'string') {
      const name = item.trim();
      if (name) variable = { name, type: 'text', defaultValue: '' };
    } else if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const name = typeof rec.name === 'string' ? rec.name.trim() : '';
      if (!name) continue;
      const rawType = typeof rec.type === 'string' ? rec.type : 'text';
      const type = VALID_VARIABLE_TYPES.includes(rawType as AgentVariableType)
        ? (rawType as AgentVariableType)
        : 'text';
      const defaultValue =
        rec.defaultValue === null || rec.defaultValue === undefined
          ? ''
          : String(rec.defaultValue);
      variable = {
        name,
        type,
        defaultValue,
        ...(typeof rec.scope === 'string' ? { scope: rec.scope } : {}),
        ...(typeof rec.description === 'string' ? { description: rec.description } : {}),
      };
    }
    if (!variable || seen.has(variable.name)) continue;
    seen.add(variable.name);
    result.push(variable);
  }
  return result;
}

/**
 * 规整 subAgents：兼容旧 {id,name} 格式 -> 新 {agentId,order}，去重、order 连续。
 */
function normalizeSubAgents(raw: unknown): SubAgentRef[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: SubAgentRef[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    // 新格式用 agentId，旧格式用 id（画布展示 id，但旧数据里它承载的就是被引用 Agent 的标识）
    const agentId =
      typeof rec.agentId === 'string'
        ? rec.agentId
        : typeof rec.id === 'string'
          ? rec.id
          : '';
    const trimmed = agentId.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push({
      agentId: trimmed,
      order: result.length,
      ...(typeof rec.alias === 'string' && rec.alias ? { alias: rec.alias } : {}),
    });
  }
  return result;
}

/** 规整整个 multi 配置：字段补全 + subAgents 迁移。 */
export function normalizeMultiConfig(raw: Partial<MultiConfig> | undefined): MultiConfig {
  const base = defaultMultiConfig();
  if (!raw) return base;
  return {
    ...base,
    ...raw,
    subAgents: normalizeSubAgents(raw.subAgents),
    sessionScope: raw.sessionScope === 'shared' ? 'shared' : 'isolated',
    onEmptyOutput: raw.onEmptyOutput === 'fail' ? 'fail' : 'skip',
    maxUpstreamChars:
      typeof raw.maxUpstreamChars === 'number' && raw.maxUpstreamChars > 0
        ? Math.min(20000, Math.floor(raw.maxUpstreamChars))
        : base.maxUpstreamChars,
    variables: normalizeVariables(raw.variables),
  };
}

export function defaultOpeningConfig(): OpeningConfig {
  return { openingMessage: '', openingQuestions: [], openingQuestionsEnabled: false };
}
