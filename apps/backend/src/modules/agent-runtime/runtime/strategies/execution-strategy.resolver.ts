import { Injectable } from '@nestjs/common';
import type { AgentExecutionInput, AgentExecutionStrategy } from '../../../../shared/types/runtime';
import type { AgentMode } from '../../../../shared/types/agent';
import { SingleAgentRunner } from '../../../single-agent/single-agent-runner';
import { MultiAgentRunner } from './multi-agent-runner';

/**
 * 策略注册表：按 Agent 的 mode 分派执行策略。
 * 取代原来「单 token 单实现」的 DI，保留 single 为默认分支，降低回归风险。
 */
@Injectable()
export class ExecutionStrategyResolver implements AgentExecutionStrategy {
  readonly mode = 'single_agent' as const;

  constructor(
    private readonly singleAgentRunner: SingleAgentRunner,
    private readonly multiAgentRunner: MultiAgentRunner,
  ) {}

  /** 按 mode 返回对应策略；multi 且编排有效时走多 Agent 管线，否则单 Agent。 */
  resolve(mode: AgentMode | undefined): AgentExecutionStrategy {
    if (mode === 'multi') return this.multiAgentRunner;
    return this.singleAgentRunner;
  }

  stream(input: AgentExecutionInput) {
    return this.resolve(input.context.agentConfig.mode).stream(input);
  }
}
