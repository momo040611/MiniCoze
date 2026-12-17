import type { AgentPublishSnapshot } from './types/publish.types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function parseAgentPublishSnapshot(
  value: unknown,
): AgentPublishSnapshot | null {
  // 快照解析必须兼容旧版本：workspaceModelId 可以不存在，但存在时必须是 string/null。
  if (!isRecord(value) || !isRecord(value.agent)) {
    return null;
  }

  const agent = value.agent;
  if (
    typeof agent.id !== 'string' ||
    typeof agent.workspaceId !== 'string' ||
    typeof agent.name !== 'string' ||
    typeof agent.systemPrompt !== 'string' ||
    typeof agent.model !== 'string' ||
    (agent.workspaceModelId !== undefined &&
      agent.workspaceModelId !== null &&
      typeof agent.workspaceModelId !== 'string') ||
    typeof agent.temperature !== 'number' ||
    typeof agent.contextLimit !== 'number' ||
    // 旧快照没有 mode/orchestration；存在时必须为字符串，避免脏快照进入运行时。
    (agent.mode !== undefined && typeof agent.mode !== 'string') ||
    (agent.orchestration !== undefined &&
      typeof agent.orchestration !== 'string')
  ) {
    return null;
  }

  if (
    !Array.isArray(value.workflows) ||
    (value.knowledges !== undefined && !Array.isArray(value.knowledges)) ||
    (value.variables !== undefined && !Array.isArray(value.variables)) ||
    !Array.isArray(value.plugins) ||
    !Array.isArray(value.channels)
  ) {
    return null;
  }

  return value as unknown as AgentPublishSnapshot;
}
