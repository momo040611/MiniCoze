import { Injectable } from '@nestjs/common';
import type { Agent } from '@prisma/client';
import {
  AgentConfig,
  AgentVariableDefinition,
  RunAgentCommand,
  RuntimeKnowledgeBinding,
  ToolDefinition,
} from '../../../shared/types/agent';
import { parseOrchestrationVariables } from '../../../shared/utils/agent-variables.util';
import {
  parseLongMemoryEnabled,
  parseMultiOrchestration,
} from '../../../shared/utils/multi-agent.util';
import { sanitizeModelName } from '../../model-management/model-name.util';
import { AgentKnowledgeBindingService } from '../../knowledge/bases/agent-knowledge-binding.service';
import {
  buildKnowledgeSearchToolDefinition,
  KNOWLEDGE_SEARCH_TOOL_NAME,
} from '../../knowledge/retrieval/knowledge-search-tool.util';
import { PluginRegistryService } from '../../plugins/plugin-registry.service';
import { AgentService } from '../../single-agent/agent.service';
import { AgentVariableService } from '../../single-agent/agent-variable.service';
import { WorkflowToolRegistryService } from '../../workflow/workflow-tool-registry.service';

const DEFAULT_MAX_TOKENS = 4096;

@Injectable()
export class AgentConfigFactory {
  constructor(
    private readonly agentService: AgentService,
    private readonly pluginRegistryService: PluginRegistryService,
    private readonly workflowToolRegistryService: WorkflowToolRegistryService,
    private readonly agentKnowledgeBindingService: AgentKnowledgeBindingService,
    private readonly agentVariableService: AgentVariableService,
  ) {}

  async build(command: RunAgentCommand): Promise<AgentConfig> {
    if (command.publishedSnapshot) {
      const snapshotAgent = command.publishedSnapshot.agent;
      const mode = (snapshotAgent.mode as AgentConfig['mode']) ?? 'chat';
      const snapshotTools = command.publishedSnapshot.tools ?? [];
      const snapshotBindings =
        command.publishedSnapshot.knowledgeBindings ?? [];

      // 发布运行优先使用快照里的 workspaceModelId，保证发布版本可复现。
      return {
        id: snapshotAgent.id,
        workspaceId: snapshotAgent.workspaceId,
        name: snapshotAgent.name,
        systemPrompt: snapshotAgent.systemPrompt,
        model: snapshotAgent.model,
        workspaceModelId:
          command.workspaceModelId ?? snapshotAgent.workspaceModelId ?? null,
        temperature: snapshotAgent.temperature,
        maxTokens: command.maxTokens ?? DEFAULT_MAX_TOKENS,
        contextLimit: snapshotAgent.contextLimit,
        tools: this.withKnowledgeSearchTool(snapshotTools, snapshotBindings),
        knowledgeBindings: snapshotBindings,
        // 发布运行优先使用快照固化的编排，保证多 Agent 版本可复现。
        mode,
        orchestration: parseMultiOrchestration(snapshotAgent.orchestration),
        variables: command.publishedSnapshot.variables ?? [],
        longMemoryEnabled: parseLongMemoryEnabled(
          snapshotAgent.orchestration,
          mode,
        ),
      };
    }

    const agent = command.preview
      ? await this.agentService.findPreviewAgentForUser(
          command.userId,
          command.agentId,
        )
      : await this.agentService.findRunnableAgentForUser(
          command.userId,
          command.agentId,
        );

    const tools =
      command.preview && command.tools?.length
        ? command.tools
        : await this.listRunnableTools(agent, command.userId);
    const knowledgeBindings =
      await this.agentKnowledgeBindingService.listRuntimeBindings({
        agentId: agent.id,
        workspaceId: agent.workspaceId,
        userId: command.userId,
      });
    const mode = (agent.mode as AgentConfig['mode']) ?? 'chat';
    const variables = await this.resolveVariables(agent.id, agent.orchestration, mode);

    return {
      id: agent.id,
      workspaceId: agent.workspaceId,
      name: agent.name,
      systemPrompt: command.systemPrompt ?? agent.systemPrompt,
      // 请求体可能携带前端模型下拉的内部占位值（__system_default__），
      // 它不是模型名，必须在覆盖前过滤，否则会污染运行记录并透传给上游。
      model: sanitizeModelName(command.model) ?? agent.model,
      // 预览运行允许请求体临时覆盖模型；未覆盖时使用 Agent 保存的模型引用。
      workspaceModelId: command.workspaceModelId ?? agent.workspaceModelId,
      temperature: command.temperature ?? agent.temperature,
      maxTokens: command.maxTokens ?? DEFAULT_MAX_TOKENS,
      contextLimit: agent.contextLimit,
      tools: this.withKnowledgeSearchTool(tools, knowledgeBindings),
      knowledgeBindings,
      mode,
      orchestration: parseMultiOrchestration(agent.orchestration),
      variables,
      longMemoryEnabled: parseLongMemoryEnabled(agent.orchestration, mode),
    };
  }

  /**
   * Agent 绑定了启用知识库时，动态注入 knowledge_search 原生工具。
   * 这样无需在插件系统里播种/绑定，发布快照运行也能自动带上该工具。
   */
  private withKnowledgeSearchTool(
    tools: ToolDefinition[],
    bindings: RuntimeKnowledgeBinding[],
  ): ToolDefinition[] {
    const enabled = bindings.filter((binding) => binding.enabled);
    if (enabled.length === 0) return tools;
    // 幂等：若上游已注入过则跳过（例如历史快照里固化了该工具）。
    if (tools.some((tool) => tool.function?.name === KNOWLEDGE_SEARCH_TOOL_NAME)) {
      return tools;
    }
    return [
      ...tools,
      buildKnowledgeSearchToolDefinition({
        knowledgeBaseNames: enabled
          .map((binding) => binding.knowledgeBaseName)
          .filter((name): name is string => Boolean(name)),
      }),
    ];
  }

  private async resolveVariables(
    agentId: string,
    orchestration: string | null,
    mode: AgentConfig['mode'],
  ): Promise<AgentVariableDefinition[]> {
    const dbVariables = await this.agentVariableService.listRuntimeVariables(agentId);
    if (dbVariables.length > 0) return dbVariables;
    // 兼容旧数据：AgentVariable 表为空时回落 orchestration JSON 里的变量配置。
    return parseOrchestrationVariables(orchestration, mode);
  }

  private async listRunnableTools(
    agent: Agent,
    userId: string,
  ): Promise<ToolDefinition[]> {
    const [pluginTools, workflowTools] = await Promise.all([
      this.pluginRegistryService.listRunnableTools({
        agentId: agent.id,
        workspaceId: agent.workspaceId,
        userId,
      }),
      this.workflowToolRegistryService.listRunnableTools({
        agentId: agent.id,
        workspaceId: agent.workspaceId,
        userId,
      }),
    ]);

    return [...pluginTools, ...workflowTools];
  }
}
