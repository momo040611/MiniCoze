import { Module } from '@nestjs/common';
import { AGENT_EXECUTION_STRATEGY } from '../../shared/tokens/runtime.tokens';
import { AiGatewayModule } from '../ai-gateway/ai-gateway.module';
import { ModelManagementModule } from '../model-management/model-management.module';
import { WorkspaceModule } from '../workspace/workspace.module';
import { AgentController } from './agent.controller';
import { AgentService } from './agent.service';
import { AgentVariableController } from './agent-variable.controller';
import { AgentVariableService } from './agent-variable.service';
import { MultiAgentValidationService } from './multi-agent-validation.service';
import { SingleAgentRunner } from './single-agent-runner';

// AgentModule 引入 ModelManagementModule 后，SingleAgentRunner 才能在运行时解析数据库模型。
@Module({
  imports: [AiGatewayModule, WorkspaceModule, ModelManagementModule],
  controllers: [AgentController, AgentVariableController],
  providers: [
    AgentService,
    AgentVariableService,
    MultiAgentValidationService,
    SingleAgentRunner,
    { provide: AGENT_EXECUTION_STRATEGY, useExisting: SingleAgentRunner },
  ],
  exports: [
    AgentService,
    AgentVariableService,
    MultiAgentValidationService,
    SingleAgentRunner,
    AGENT_EXECUTION_STRATEGY,
  ],
})
export class AgentModule {}
