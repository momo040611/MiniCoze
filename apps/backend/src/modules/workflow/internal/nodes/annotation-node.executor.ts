import { Injectable } from '@nestjs/common';
import {
  WorkflowNodeExecutionContext,
  WorkflowNodeExecutionResult,
  WorkflowNodeExecutor,
} from './workflow-node-executor';

/**
 * 注释节点：只承载画布上的说明文字，不参与业务计算。
 * 画布允许把它连进主路径，缺少执行器时整次运行会抛
 * 「暂不支持的节点类型: annotation」。这里原样透传上一节点文本，
 * 既不改变图结构，也不会中断下游节点。
 */
@Injectable()
export class AnnotationNodeExecutor implements WorkflowNodeExecutor {
  readonly type = 'annotation';

  execute(
    context: WorkflowNodeExecutionContext,
  ): Promise<WorkflowNodeExecutionResult> {
    return Promise.resolve({
      output: {
        text: context.state.currentText,
      },
    });
  }
}
