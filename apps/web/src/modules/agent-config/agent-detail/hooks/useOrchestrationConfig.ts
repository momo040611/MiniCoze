import { useState, useMemo, useCallback, useEffect } from 'react';
import type { OrchestrationConfig, PlannerConfig, FlowConfig, MultiConfig, OpeningConfig } from '../types';
import { parseOrchestration, serializeOrchestration, defaultPlannerConfig, defaultFlowConfig, defaultMultiConfig, defaultOpeningConfig, normalizeMultiConfig, normalizeVariables } from '../utils';

interface UseOrchestrationConfigOptions {
  initialOrchestration: string;
  agentId: string;
  agentOpeningMessage: string;
  setDirty: (dirty: boolean) => void;
}

/**
 * 编排配置（orchestration JSON）的读写。
 *
 * 注意：模型选择已改为由 Agent.workspaceModelId 独立管理，这里**不再**通过
 * planner.selectedModel 反向 setModel。旧联动会在用户改动任意编排配置时，
 * 把模型重置回 defaultPlannerConfig 里硬编码的 DeepSeek，导致新选的模型丢失。
 */
export function useOrchestrationConfig({
  initialOrchestration,
  agentId,
  agentOpeningMessage,
  setDirty,
}: UseOrchestrationConfigOptions) {
  const [orchestration, setOrchestration] = useState(initialOrchestration);

  useEffect(() => {
    setOrchestration(initialOrchestration);
  }, [agentId]);

  const parsedConfig = useMemo(() => parseOrchestration(orchestration), [orchestration]);

  const plannerConfig = useMemo(() => {
    const merged = { ...defaultPlannerConfig(), ...parsedConfig.planner };
    return { ...merged, variables: normalizeVariables(merged.variables) };
  }, [parsedConfig.planner]);
  const flowConfig = useMemo(() => {
    const merged = { ...defaultFlowConfig(), ...parsedConfig.flow };
    return { ...merged, variables: normalizeVariables(merged.variables) };
  }, [parsedConfig.flow]);
  const multiConfig = useMemo(
    () => normalizeMultiConfig(parsedConfig.multi),
    [parsedConfig.multi],
  );
  const openingConfig = useMemo(
    () => ({
      ...defaultOpeningConfig(),
      openingMessage: agentOpeningMessage,
      ...parsedConfig.opening,
    }),
    [agentOpeningMessage, parsedConfig.opening],
  );

  const updateOrchestration = useCallback(
    (patch: Partial<OrchestrationConfig>) => {
      const next = serializeOrchestration({ ...parsedConfig, ...patch });
      setOrchestration(next);
      setDirty(true);
    },
    [parsedConfig, setDirty],
  );

  const handlePlannerConfigChange = useCallback(
    (config: PlannerConfig) => {
      updateOrchestration({ planner: config });
    },
    [updateOrchestration],
  );
  const handleFlowConfigChange = useCallback(
    (config: FlowConfig) => updateOrchestration({ flow: config }),
    [updateOrchestration],
  );
  const handleMultiConfigChange = useCallback(
    (config: MultiConfig) => updateOrchestration({ multi: config }),
    [updateOrchestration],
  );
  const handleOpeningConfigChange = useCallback(
    (config: OpeningConfig) => updateOrchestration({ opening: config }),
    [updateOrchestration],
  );

  return {
    orchestration,
    parsedConfig,
    plannerConfig,
    flowConfig,
    multiConfig,
    openingConfig,
    updateOrchestration,
    handlePlannerConfigChange,
    handleFlowConfigChange,
    handleMultiConfigChange,
    handleOpeningConfigChange,
  } as const;
}
