import type { ChatMessage } from '../types/agent';
import {
  DEFAULT_MULTI_ORCHESTRATION,
  type MultiOrchestration,
  type OnEmptyOutput,
  type SessionScope,
  type SubAgentRef,
  type UpstreamPayload,
} from '../types/agent';

/**
 * 多 Agent 编排的共享协议：解析、规整、上游输出注入、环检测。
 * 前端画布与后端运行时必须引用同一套规则，禁止在 runner 内手写消息拼接。
 */

const VALID_SESSION_SCOPES: SessionScope[] = ['isolated', 'shared'];
const VALID_EMPTY_POLICIES: OnEmptyOutput[] = ['skip', 'fail'];
const MAX_UPSTREAM_CHARS_CAP = 20000;

/** 解析 orchestration JSON；任何脏数据都安全回落到默认编排，绝不抛错到运行时。 */
export function parseMultiOrchestration(raw: string | null | undefined): MultiOrchestration {
  const fallback = { ...DEFAULT_MULTI_ORCHESTRATION, subAgents: [] };
  if (!raw || typeof raw !== 'string') return fallback;

  let parsed: Record<string, unknown>;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fallback;
    parsed = value as Record<string, unknown>;
  } catch {
    return fallback;
  }

  const multi = isRecord(parsed.multi) ? parsed.multi : {};
  const subAgents = normalizeSubAgents(multi);

  // 会话策略/空输出策略/长度上限可能位于 multi 内（前端落库位置）或顶层（历史兼容），优先 multi。
  const pickEnum = <T extends string>(valid: T[], a: unknown, b: unknown, fallbackValue: T): T => {
    if (valid.includes(a as T)) return a as T;
    if (valid.includes(b as T)) return b as T;
    return fallbackValue;
  };
  const sessionScope = pickEnum(
    VALID_SESSION_SCOPES,
    multi.sessionScope,
    parsed.sessionScope,
    fallback.sessionScope,
  );
  const onEmptyOutput = pickEnum(
    VALID_EMPTY_POLICIES,
    multi.onEmptyOutput,
    parsed.onEmptyOutput,
    fallback.onEmptyOutput,
  );

  const rawMax =
    typeof multi.maxUpstreamChars === 'number'
      ? multi.maxUpstreamChars
      : typeof parsed.maxUpstreamChars === 'number'
        ? parsed.maxUpstreamChars
        : fallback.maxUpstreamChars;
  const maxUpstreamChars = Math.max(1, Math.min(MAX_UPSTREAM_CHARS_CAP, Math.floor(rawMax)));

  return { subAgents, sessionScope, onEmptyOutput, maxUpstreamChars };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 解析长期记忆开关：multi 模式优先 multi.longMemoryEnabled，否则回落 planner.longMemoryEnabled，
 * 缺省/脏数据一律 false（不生成、不注入摘要）。
 */
export function parseLongMemoryEnabled(
  raw: string | null | undefined,
  mode?: string | null,
): boolean {
  if (!raw || typeof raw !== 'string') return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return false;
  }
  if (!isRecord(parsed)) return false;
  const multi = isRecord(parsed.multi) ? parsed.multi : null;
  const planner = isRecord(parsed.planner) ? parsed.planner : null;
  if (
    mode === 'multi' &&
    typeof multi?.longMemoryEnabled === 'boolean'
  ) {
    return multi.longMemoryEnabled;
  }
  if (typeof planner?.longMemoryEnabled === 'boolean') {
    return planner.longMemoryEnabled;
  }
  if (typeof multi?.longMemoryEnabled === 'boolean') {
    return multi.longMemoryEnabled;
  }
  if (typeof parsed.longMemoryEnabled === 'boolean') {
    return parsed.longMemoryEnabled;
  }
  return false;
}

/** 从解析后的 multi 配置中规整出 SubAgentRef[]：去重、校验 agentId、order 连续。 */
function normalizeSubAgents(multiRaw: unknown): SubAgentRef[] {
  const multi = isRecord(multiRaw) ? multiRaw : {};
  const list = Array.isArray(multi.subAgents) ? multi.subAgents : [];
  const seen = new Set<string>();
  const result: SubAgentRef[] = [];
  for (const item of list) {
    if (!isRecord(item)) continue;
    const agentId = typeof item.agentId === 'string' ? item.agentId.trim() : '';
    if (!agentId || seen.has(agentId)) continue;
    seen.add(agentId);
    result.push({
      agentId,
      order: result.length,
      alias: typeof item.alias === 'string' && item.alias.trim() ? item.alias : undefined,
    });
  }
  return result;
}

/** 供保存/发布校验使用：从原始 orchestration 字符串提取 agentId 引用列表（去重、有序）。 */
export function extractSubAgentIds(raw: string | null | undefined): string[] {
  return parseMultiOrchestration(raw).subAgents.map((s) => s.agentId);
}

/**
 * 检测引用图是否成环。graph: 当前 Agent -> 其引用的子 Agent id 列表。
 * 返回环路径（如 ['A','B','A']），无环返回 null。
 */
export function detectDependencyCycle(
  startAgentId: string,
  graph: Map<string, string[]>,
): string[] | null {
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const color = new Map<string, number>();
  const stack: string[] = [];

  const visit = (node: string): string[] | null => {
    color.set(node, GRAY);
    stack.push(node);

    for (const child of graph.get(node) ?? []) {
      if (child === node) {
        return [...stack, child]; // 自引用
      }
      const c = color.get(child) ?? WHITE;
      if (c === GRAY) {
        const idx = stack.indexOf(child);
        return [...stack.slice(idx), child];
      }
      if (c === WHITE) {
        const cycle = visit(child);
        if (cycle) return cycle;
      }
    }

    stack.pop();
    color.set(node, BLACK);
    return null;
  };

  return visit(startAgentId);
}

/** 截断文本并加标记；未截断时原样返回。 */
export function truncateUpstream(content: string, maxChars: number): { content: string; truncated: boolean } {
  if (content.length <= maxChars) return { content, truncated: false };
  return {
    content: `${content.slice(0, maxChars)}\n（内容已截断）`,
    truncated: true,
  };
}

/**
 * 统一构造注入下游的消息。所有下游看到的输入格式完全一致。
 * upstreams 必须按 order 升序（调用方保证，这里也做一次排序兜底）。
 */
export function buildUpstreamMessage(
  originalInput: string,
  upstreams: UpstreamPayload[],
): ChatMessage[] {
  const sorted = [...upstreams].sort((a, b) => a.order - b.order);

  if (sorted.length === 0) {
    return [{ role: 'user', content: originalInput }];
  }

  const systemMessage: ChatMessage = {
    role: 'system',
    content:
      '你正在与其他 Agent 协作处理任务。以下是上游 Agent 的处理结果，请基于它们继续完成你的部分。',
  };

  const parts: string[] = [];
  for (const up of sorted) {
    const label = up.alias || up.agentId;
    parts.push(
      `【上游 Agent：${label}（第 ${up.order + 1} 步）】\n${up.content}${up.truncated ? '\n（内容已截断）' : ''}`,
    );
  }
  parts.push(`【用户原始问题】\n${originalInput}`);

  return [systemMessage, { role: 'user', content: parts.join('\n\n') }];
}

/** 派生隔离会话 id，保证不同子 Agent 的历史互不污染。 */
export function deriveIsolatedConversationId(parentConversationId: string, agentId: string): string {
  return `${parentConversationId}::sub::${agentId}`;
}
