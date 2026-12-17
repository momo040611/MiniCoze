import { Injectable } from '@nestjs/common';
import type { ToolCall, ToolResult } from '../../../shared/types/agent';
import type {
  RuntimeContext,
  ToolExecutor,
} from '../../../shared/types/runtime';
import { KnowledgeSearchToolService } from './knowledge-search-tool.service';
import { PluginExecutionService } from '../../plugins/plugin-execution.service';
import { WorkflowToolExecutionService } from '../../workflow/workflow-tool-execution.service';

@Injectable()
export class RuntimeToolExecutionService implements ToolExecutor {
  constructor(
    private readonly pluginExecutionService: PluginExecutionService,
    private readonly workflowToolExecutionService: WorkflowToolExecutionService,
    private readonly knowledgeSearchToolService: KnowledgeSearchToolService,
  ) {}

  execute(input: {
    toolCall: ToolCall;
    context: RuntimeContext;
  }): Promise<ToolResult> {
    // 知识库检索是 runtime 原生工具，必须先于插件解析（其函数名无 __ 分隔符）。
    if (this.knowledgeSearchToolService.supports(input.toolCall.function.name)) {
      return this.knowledgeSearchToolService.execute({
        toolCall: input.toolCall,
        context: input.context,
      });
    }

    if (
      this.workflowToolExecutionService.supports(input.toolCall.function.name)
    ) {
      return this.workflowToolExecutionService.execute({
        functionName: input.toolCall.function.name,
        rawArguments: input.toolCall.function.arguments,
        toolCallId: input.toolCall.id,
        context: input.context,
      });
    }

    return this.pluginExecutionService.execute(input);
  }
}
