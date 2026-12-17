import React, { useEffect, useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { AgentDetail, type AgentDetailData } from './agent-detail';
import type { AgentMode, AgentVariableConfig } from './agent-detail/types';
import { parseOrchestration, serializeOrchestration } from './agent-detail/utils';
import { getAgentDetail, getAgentVariables, type AgentVariableDto } from '../../api/agent-config/index';

function toVariableConfig(dto: AgentVariableDto): AgentVariableConfig {
  const rawType = dto.type === 'number' || dto.type === 'boolean' ? dto.type : 'text';
  return {
    name: dto.name,
    type: rawType,
    defaultValue: dto.defaultValue ?? '',
    ...(dto.scope ? { scope: dto.scope } : {}),
    ...(dto.description ? { description: dto.description } : {}),
  };
}

/** 变量真源是后端 AgentVariable 表：有数据时覆盖当前模式编排段里的变量回显。 */
function mergeBackendVariables(
  orchestration: string,
  mode: AgentMode,
  variables: AgentVariableConfig[],
): string {
  if (variables.length === 0) return orchestration;
  const parsed = parseOrchestration(orchestration) as Record<string, unknown>;
  const key = mode === 'multi' ? 'multi' : mode === 'single' ? 'flow' : 'planner';
  const current = parsed[key];
  const section = current && typeof current === 'object' && !Array.isArray(current)
    ? (current as Record<string, unknown>)
    : {};
  parsed[key] = { ...section, variables };
  return serializeOrchestration(parsed);
}

export function AgentDetailPage() {
  const { agentId } = useParams<{ agentId: string }>();
  const navigate = useNavigate();
  const [agent, setAgent] = useState<AgentDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const loadAgent = useCallback(async () => {
    if (!agentId) return;
    setLoading(true);
    setError(null);
    try {
      const [detail, rawVariables] = await Promise.all([
        getAgentDetail(agentId),
        getAgentVariables(agentId).catch(() => [] as AgentVariableDto[]),
      ]);
      if (!detail) {
        setError('智能体不存在');
        return;
      }
      const variables = rawVariables.map(toVariableConfig);
      const detailData: AgentDetailData = {
        id: detail.id,
        name: detail.name,
        avatar: detail.avatar,
        description: detail.description,
        mode: detail.mode,
        persona: detail.persona,
        orchestration: mergeBackendVariables(detail.orchestration, detail.mode, variables),
        model: detail.model ?? 'deepseek-v4-flash',
        workspaceModelId: detail.workspaceModelId ?? null,
        temperature: detail.temperature ?? 0.7,
        openingMessage: detail.openingMessage ?? '',
        contextLimit: detail.contextLimit ?? 20,
        status: detail.status ?? 'DRAFT',
      };
      setAgent(detailData);
    } catch {
      setError('加载智能体失败');
    } finally {
      setLoading(false);
    }
  }, [agentId]);

  const refreshAgent = useCallback(async () => {
    if (!agentId) return;
    try {
      const [detail, rawVariables] = await Promise.all([
        getAgentDetail(agentId),
        getAgentVariables(agentId).catch(() => [] as AgentVariableDto[]),
      ]);
      if (!detail) return;
      const variables = rawVariables.map(toVariableConfig);
      const detailData: AgentDetailData = {
        id: detail.id,
        name: detail.name,
        avatar: detail.avatar,
        description: detail.description,
        mode: detail.mode,
        persona: detail.persona,
        orchestration: mergeBackendVariables(detail.orchestration, detail.mode, variables),
        model: detail.model ?? 'deepseek-v4-flash',
        workspaceModelId: detail.workspaceModelId ?? null,
        temperature: detail.temperature ?? 0.7,
        openingMessage: detail.openingMessage ?? '',
        contextLimit: detail.contextLimit ?? 20,
        status: detail.status ?? 'DRAFT',
      };
      setAgent(detailData);
    } catch {
      // silently ignore refresh failures
    }
  }, [agentId]);

  useEffect(() => {
    loadAgent();
  }, [loadAgent]);

  const handleBack = useCallback(() => {
    navigate('/agents');
  }, [navigate]);

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}>
        <span>加载中...</span>
      </div>
    );
  }

  if (error || !agent) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', height: '100%', gap: 16 }}>
        <span>{error ?? '智能体不存在'}</span>
        <button onClick={handleBack}>返回列表</button>
      </div>
    );
  }
  return <AgentDetail agent={agent} onBack={handleBack} onAgentUpdated={refreshAgent} />;
}
