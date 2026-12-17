import { Injectable } from '@nestjs/common';
import type { ChatMessage, RunAgentCommand, RuntimeEvent } from '../../../../shared/types/agent';
import type {
  AgentExecutionInput,
  AgentExecutionStrategy,
  RuntimeContext,
} from '../../../../shared/types/runtime';
import { applyAgentVariables } from '../../../../shared/utils/agent-variables.util';
import {
  buildUpstreamMessage,
  deriveIsolatedConversationId,
  truncateUpstream,
} from '../../../../shared/utils/multi-agent.util';
import { SingleAgentRunner } from '../../../single-agent/single-agent-runner';
import { AgentConfigFactory } from '../agent-config.factory';
import { RunCanceledError } from '../run-lifecycle.errors';

/** 运行时环检测兜底：超过该深度或重复 agentId 立即中断。 */
const MAX_PIPELINE_DEPTH = 8;

/**
 * 多 Agent 顺序管线（L1）：
 * 按 orchestration.subAgents 的 order 依次执行，每个子 Agent 用它自身的
 * systemPrompt/模型/工具/知识，前一个输出经统一协议注入下一个，最后一个输出为整体回复。
 *
 * 不自己实现 LLM 流，而是复用 SingleAgentRunner.stream 执行每个子 Agent，
 * 在其前后包裹 sub_agent.* 事件，保证事件语义与单 Agent 完全一致。
 */
@Injectable()
export class MultiAgentRunner implements AgentExecutionStrategy {
  readonly mode = 'multi_agent' as const;

  constructor(
    private readonly configFactory: AgentConfigFactory,
    private readonly singleAgentRunner: SingleAgentRunner,
  ) {}

  async *stream(input: AgentExecutionInput): AsyncGenerator<RuntimeEvent, string, void> {
    const { context, toolExecutor, signal, maxToolRounds } = input;
    const orchestration = context.agentConfig.orchestration;
    const subAgents = orchestration?.subAgents ?? [];

    if (subAgents.length === 0) {
      // 空编排：安全降级为单 Agent，由上层事件体现，不静默失败。
      yield {
        type: 'sub_agent.failed',
        runId: context.runId,
        agentId: context.agentId,
        name: context.agentConfig.name,
        order: 0,
        error: '多 Agent 模式未配置任何子 Agent，已降级为单 Agent 运行',
      };
      return yield* this.singleAgentRunner.stream(input);
    }

    const maxChars = orchestration?.maxUpstreamChars ?? 8000;
    const sessionScope = orchestration?.sessionScope ?? 'isolated';
    const onEmptyOutput = orchestration?.onEmptyOutput ?? 'skip';

    const upstreams: Array<{
      agentId: string;
      alias?: string;
      order: number;
      content: string;
      truncated: boolean;
    }> = [];
    const visited = new Set<string>();
    let finalAnswer = '';

    for (const ref of subAgents) {
      if (signal?.aborted) throw new RunCanceledError(`运行 ${context.runId} 已被取消`);
      if (visited.has(ref.agentId)) {
        throw new Error(
          `多 Agent 循环引用已中断：子 Agent ${ref.agentId} 被执行超过一次，请检查编排配置`,
        );
      }
      if (upstreams.length >= MAX_PIPELINE_DEPTH) {
        throw new Error(`多 Agent 管线深度超过上限（${MAX_PIPELINE_DEPTH}），已终止运行`);
      }
      visited.add(ref.agentId);

      const order = upstreams.length;
      yield {
        type: 'sub_agent.started',
        runId: context.runId,
        agentId: ref.agentId,
        name: ref.alias || ref.agentId,
        order,
        total: subAgents.length,
      };

      // 构建子 Agent 配置：发布态取子 Agent 自身发布快照，预览态取草稿；
      // 由 configFactory 统一处理，天然复用子 Agent 的模型/工具/知识绑定。
      let childConfig;
      try {
        const childCommand: RunAgentCommand = {
          agentId: ref.agentId,
          userId: context.userId,
          message: context.input.content ?? '',
          preview: context.isPreview,
        };
        childConfig = await this.configFactory.build(childCommand);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        yield {
          type: 'sub_agent.failed',
          runId: context.runId,
          agentId: ref.agentId,
          name: ref.alias || ref.agentId,
          order,
          error: `子 Agent 不可用：${message}`,
        };
        if (onEmptyOutput === 'fail') throw error;
        continue;
      }

      // 会话策略：isolated 派生独立会话且不加载主历史；shared 沿用主会话历史。
      const childConversationId =
        sessionScope === 'isolated'
          ? deriveIsolatedConversationId(context.conversationId, ref.agentId)
          : context.conversationId;
      const childContext: RuntimeContext = {
        ...context,
        agentId: ref.agentId,
        conversationId: childConversationId,
        agentConfig: childConfig,
        history:
          sessionScope === 'shared' ? context.history : [],
      };

      // 统一协议注入上游输出 + 原始问题；子 Agent 自身 systemPrompt 置顶。
      const upstreamMessage = buildUpstreamMessage(
        context.input.content ?? '',
        upstreams,
      );
      const childMessages: ChatMessage[] = [
        {
          role: 'system',
          content: applyAgentVariables(
            childConfig.systemPrompt,
            childConfig.variables,
          ),
        },
        ...upstreamMessage,
      ];

      const childAnswer = yield* this.singleAgentRunner.stream({
        context: childContext,
        messages: childMessages,
        toolExecutor,
        signal,
        maxToolRounds,
      });

      const trimmed = childAnswer.trim();
      if (!trimmed) {
        const reason = '子 Agent 未产生任何输出';
        yield {
          type: 'sub_agent.skipped',
          runId: context.runId,
          agentId: ref.agentId,
          name: ref.alias || ref.agentId,
          order,
          reason,
        };
        if (onEmptyOutput === 'fail') throw new Error(`${reason}：${ref.agentId}`);
        continue;
      }

      const { content, truncated } = truncateUpstream(trimmed, maxChars);
      upstreams.push({
        agentId: ref.agentId,
        alias: ref.alias,
        order,
        content,
        truncated,
      });
      yield {
        type: 'sub_agent.completed',
        runId: context.runId,
        agentId: ref.agentId,
        name: ref.alias || ref.agentId,
        order,
        content,
        truncated,
      };
      finalAnswer = content;
    }

    if (!finalAnswer) {
      throw new Error('多 Agent 管线中所有子 Agent 均未产生有效输出');
    }

    return finalAnswer;
  }
}
