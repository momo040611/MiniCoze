import type {
  AgentVariableDefinition,
  AgentVariableType,
} from '../types/agent';

const PLACEHOLDER_PATTERN = /\{\{\s*([^{}\s]+)\s*\}\}/g;
const VALID_TYPES: AgentVariableType[] = ['text', 'number', 'boolean'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function normalizeValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value);
}

/**
 * 运行时变量注入：
 * 1. 把 systemPrompt 中已定义变量的 {{变量名}} 占位符替换为默认值；
 * 2. 未被占位符引用但默认值非空的变量，附加到末尾【变量】清单，便于模型直接引用。
 */
export function applyAgentVariables(
  systemPrompt: string,
  variables?: AgentVariableDefinition[] | null,
): string {
  if (!systemPrompt) return systemPrompt;
  const list = (variables ?? []).filter(
    (item): item is AgentVariableDefinition =>
      isRecord(item) && typeof item.name === 'string' && item.name.trim().length > 0,
  );
  if (list.length === 0) return systemPrompt;

  const byName = new Map<string, AgentVariableDefinition>();
  for (const variable of list) {
    const name = variable.name.trim();
    if (!byName.has(name)) byName.set(name, variable);
  }

  const used = new Set<string>();
  const replaced = systemPrompt.replace(
    PLACEHOLDER_PATTERN,
    (match: string, rawName: string) => {
      const variable = byName.get(rawName);
      if (!variable) return match;
      used.add(rawName);
      return normalizeValue(variable.defaultValue);
    },
  );

  const appendix = Array.from(byName.values())
    .map((variable) => ({
      name: variable.name.trim(),
      value: normalizeValue(variable.defaultValue),
    }))
    .filter((item) => item.value.trim().length > 0 && !used.has(item.name));
  if (appendix.length === 0) return replaced;

  return `${replaced}\n\n【变量】\n${appendix
    .map((item) => `- ${item.name}: ${item.value}`)
    .join('\n')}`;
}

function normalizeVariableItem(item: unknown): AgentVariableDefinition | null {
  if (typeof item === 'string') {
    const name = item.trim();
    return name ? { name, type: 'text', defaultValue: '' } : null;
  }
  if (!isRecord(item)) return null;
  const name = typeof item.name === 'string' ? item.name.trim() : '';
  if (!name) return null;
  const rawType = typeof item.type === 'string' ? item.type : 'text';
  const type = VALID_TYPES.includes(rawType as AgentVariableType)
    ? rawType
    : 'text';
  return {
    name,
    type,
    defaultValue: normalizeValue(item.defaultValue),
    scope: typeof item.scope === 'string' ? item.scope : undefined,
    description: typeof item.description === 'string' ? item.description : undefined,
  };
}

/**
 * 旧数据兼容：AgentVariable 表为空时，从 orchestration JSON 的
 * planner/flow/multi.variables 回落读取（同时兼容 string[] 与对象数组）。
 */
export function parseOrchestrationVariables(
  raw: string | null | undefined,
  mode?: string | null,
): AgentVariableDefinition[] {
  if (!raw || typeof raw !== 'string') return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!isRecord(parsed)) return [];

  const sections: unknown[] = [];
  if (mode === 'multi' && isRecord(parsed.multi)) {
    sections.push(parsed.multi.variables);
  }
  if (isRecord(parsed.planner)) sections.push(parsed.planner.variables);
  if (isRecord(parsed.flow)) sections.push(parsed.flow.variables);
  if (isRecord(parsed.multi)) sections.push(parsed.multi.variables);

  const seen = new Set<string>();
  const result: AgentVariableDefinition[] = [];
  for (const section of sections) {
    if (!Array.isArray(section)) continue;
    for (const item of section) {
      const normalized = normalizeVariableItem(item);
      if (!normalized || seen.has(normalized.name)) continue;
      seen.add(normalized.name);
      result.push(normalized);
    }
  }
  return result;
}
