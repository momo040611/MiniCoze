import { useState, useCallback, useRef, useEffect } from 'react';
import { message } from 'antd';
import type { AgentMode } from '../types';
import { replaceAgentVariables, updateAgent } from '../../../../api/agent-config/index';
import { toWorkspaceModelId } from '../../../../api/agent-config/model-options';
import { bindAgentTools, getPluginDetail } from '../../../../api/plugins';
import { knowledgeApi } from '../../../../api/knowledge-base';
import { replaceAgentWorkflowBindings } from '../../../../api/workflows';
import { normalizeVariables, parseOrchestration } from '../utils';
import type { AgentVariableConfig, OrchestrationConfig } from '../types';

interface SaveState {
  mode: AgentMode;
  persona: string;
  orchestration: string;
  model: string;
  temperature: number;
  openingMessage: string;
  contextLimit: number;
}

type SaveOutcome = { ok: true } | { ok: false; error: unknown };

interface UseAgentSaveOptions {
  agentId: string;
  onAgentUpdated: () => void;
  onSaveCompleted: () => void;
}

/** 从编排配置中提取所有插件 ID（去重） */
function collectPluginIds(config: OrchestrationConfig): string[] {
  const ids = new Set<string>();
  for (const section of [config.planner, config.multi]) {
    section?.plugins.forEach((id) => ids.add(id));
  }
  return Array.from(ids);
}

function collectKnowledgeBaseIds(config: OrchestrationConfig): string[] {
  const ids = new Set<string>();
  for (const section of [config.planner, config.flow, config.multi]) {
    section?.databases.forEach((id) => ids.add(id));
  }
  return Array.from(ids);
}

function collectWorkflowIds(config: OrchestrationConfig): string[] {
  const ids = new Set<string>();
  for (const section of [config.planner, config.flow, config.multi]) {
    section?.workflows.forEach((id) => ids.add(id));
  }
  return Array.from(ids);
}

function collectAgentVariables(config: OrchestrationConfig): AgentVariableConfig[] {
  const seen = new Set<string>();
  const result: AgentVariableConfig[] = [];
  for (const section of [config.planner, config.flow, config.multi]) {
    for (const variable of normalizeVariables(section?.variables)) {
      if (seen.has(variable.name)) continue;
      seen.add(variable.name);
      result.push(variable);
    }
  }
  return result;
}

function formatBindingError(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  const maybe = error as { response?: { data?: { message?: string } } } | null;
  return maybe?.response?.data?.message ?? String(error ?? '未知错误');
}

/** 同步插件绑定到后端（失败上抛，由保存流程统一汇总提示） */
async function syncPluginBindings(agentId: string, orchestration: string): Promise<void> {
  const config = parseOrchestration(orchestration);
  const pluginIds = collectPluginIds(config);

  // 任一插件详情拉取失败都必须上抛：否则会用不完整的 bindings 覆盖后端，
  // replaceForAgent 的 deleteMany 会把已有绑定清空，用户却完全无感知。
  const pluginDetails = await Promise.all(
    pluginIds.map(async (id) => {
      const detail = await getPluginDetail(id);
      if (!detail) {
        throw new Error(`插件 ${id} 详情获取失败`);
      }
      return detail;
    }),
  );
  const allTools = pluginDetails.flatMap((p) => p.tools.filter((t) => t.enabled));

  await bindAgentTools(agentId, allTools);
}

/** 同步知识库绑定到后端（失败上抛，由保存流程统一汇总提示） */
async function syncKnowledgeBindings(agentId: string, orchestration: string): Promise<void> {
  const config = parseOrchestration(orchestration);
  const knowledgeBaseIds = collectKnowledgeBaseIds(config);

  await knowledgeApi.replaceAgentKnowledgeBindings(
    agentId,
    knowledgeBaseIds.map((id) => ({
      knowledgeBaseId: id,
      enabled: true,
    })),
  );
}

/** 同步变量到后端（失败上抛，由保存流程统一汇总提示） */
async function syncAgentVariables(agentId: string, orchestration: string): Promise<void> {
  const config = parseOrchestration(orchestration);
  const variables = collectAgentVariables(config);

  await replaceAgentVariables(
    agentId,
    variables.map((variable) => ({
      name: variable.name,
      type: variable.type,
      defaultValue: variable.defaultValue,
      scope: variable.scope,
      description: variable.description,
    })),
  );
}

/** 同步工作流绑定到后端（失败上抛，由保存流程统一汇总提示） */
async function syncWorkflowBindings(agentId: string, orchestration: string): Promise<void> {
  const config = parseOrchestration(orchestration);
  const workflowIds = collectWorkflowIds(config);

  await replaceAgentWorkflowBindings(
    agentId,
    workflowIds.map((id) => ({
      workflowId: id,
      enabled: true,
    })),
  );
}

export function useAgentSave({ agentId, onAgentUpdated, onSaveCompleted }: UseAgentSaveOptions) {
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [autoSaveError, setAutoSaveError] = useState(false);
  // 手动保存与自动保存共用同一个「在途保存」Promise：两个入口都复用它，
  // 避免并发发出两个 PATCH（P1-8）。
  const saveInFlightRef = useRef<Promise<SaveOutcome> | null>(null);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveStateRef = useRef<SaveState>({
    mode: 'chat' as AgentMode,
    persona: '',
    orchestration: '',
    model: '',
    temperature: 0,
    openingMessage: '',
    contextLimit: 0,
  });

  // 自动保存 1.5s 触发一次，绑定持续失败时避免反复弹同一个提示。
  const lastBindingWarningRef = useRef('');

  const doSave = useCallback(async () => {
    const current = saveStateRef.current;
    // 主字段保存失败属于致命错误：必须让 handleSave 返回失败并中断后续发布。
    await updateAgent(agentId, {
      mode: current.mode,
      persona: current.persona,
      orchestration: current.orchestration,
      // 模型选择写入新链路 workspaceModelId；不再覆写 legacy model 字段，
      // 否则会把 workspaceModelId 当成模型名写库，破坏内置 DeepSeek 兜底。
      workspaceModelId: toWorkspaceModelId(current.model),
      temperature: current.temperature,
      openingMessage: current.openingMessage,
      contextLimit: current.contextLimit,
    });

    // 资源绑定与主字段保存解耦：
    // - 绑定失败不再拖垮整次保存（否则主字段已写库却弹「保存失败」，形成半保存状态）
    // - 但必须显式提示，不能像以前那样 console.error 一下就静默吞掉
    //   （表现为「UI 显示已保存、插件/工作流其实从未绑上」）。
    const labels = ['插件', '知识库', '工作流', '变量'];
    const results = await Promise.allSettled([
      syncPluginBindings(agentId, current.orchestration),
      syncKnowledgeBindings(agentId, current.orchestration),
      syncWorkflowBindings(agentId, current.orchestration),
      syncAgentVariables(agentId, current.orchestration),
    ]);
    const failures = results
      .map((result, index) =>
        result.status === 'rejected'
          ? `${labels[index]}：${formatBindingError(result.reason)}`
          : null,
      )
      .filter((item): item is string => item !== null);

    if (failures.length > 0) {
      console.error('[资源绑定同步失败]', failures);
      const signature = failures.join('|');
      if (lastBindingWarningRef.current !== signature) {
        message.warning({
          content: `主配置已保存，但资源绑定失败：${signature}。请检查插件是否已启用、工作流是否已发布、变量名是否合法。`,
          duration: 6,
        });
        lastBindingWarningRef.current = signature;
      }
    } else {
      lastBindingWarningRef.current = '';
    }

    setSaved(true);
    setAutoSaveError(false);
    setTimeout(() => setSaved(false), 2000);
    onSaveCompleted();
    onAgentUpdated();
  }, [agentId, onAgentUpdated, onSaveCompleted]);

  /**
   * 统一的保存入口：若已有（手动或自动）保存在途，直接复用它的结果。
   * 返回结构保留原始错误，交给各入口按需提示。
   */
  const runSave = useCallback((): Promise<SaveOutcome> => {
    if (saveInFlightRef.current) {
      return saveInFlightRef.current;
    }

    const task = doSave()
      .then((): SaveOutcome => ({ ok: true }))
      .catch((error): SaveOutcome => ({ ok: false, error }));
    saveInFlightRef.current = task;
    void task.finally(() => {
      if (saveInFlightRef.current === task) {
        saveInFlightRef.current = null;
      }
    });
    return task;
  }, [doSave]);

  const performAutoSave = useCallback(async () => {
    const outcome = await runSave();
    if (!outcome.ok) {
      console.error('[自动保存失败]', outcome.error);
      setAutoSaveError(true);
    }
  }, [runSave]);

  const handleSave = useCallback(async (): Promise<boolean> => {
    setSaving(true);
    try {
      const outcome = await runSave();
      if (!outcome.ok) {
        console.error('[手动保存失败]', outcome.error);
        message.error(`保存失败：${formatBindingError(outcome.error)}`);
        return false;
      }
      return true;
    } finally {
      setSaving(false);
    }
  }, [runSave]);

  /**
   * 离开页面前把 debounce 中的待保存配置落库（P1-7）。
   * 有在途保存时复用它，不重复发请求；返回是否保存成功。
   */
  const flushPendingSave = useCallback(async (): Promise<boolean> => {
    const pending = autoSaveTimerRef.current;
    if (!pending && !saveInFlightRef.current) {
      return true;
    }
    if (pending) {
      clearTimeout(pending);
      autoSaveTimerRef.current = null;
    }

    const outcome = await runSave();
    if (!outcome.ok) {
      console.error('[离开前保存失败]', outcome.error);
    }
    return outcome.ok;
  }, [runSave]);

  // cleanup 只在组件真正卸载时执行：用 ref 持有最新函数，
  // 避免依赖变化导致 React 提前调用 cleanup、误把「待保存」当成「离开」。
  const flushRef = useRef(flushPendingSave);
  flushRef.current = flushPendingSave;
  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        void flushRef.current();
      }
    };
  }, []);

  return {
    saveStateRef,
    handleSave,
    performAutoSave,
    flushPendingSave,
    autoSaveTimerRef,
    saving,
    saved,
    autoSaveError,
    clearAutoSaveError: () => setAutoSaveError(false),
  } as const;
}
