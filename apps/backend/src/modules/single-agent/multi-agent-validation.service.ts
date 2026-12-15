import { HttpStatus, Injectable } from '@nestjs/common';
import { AgentStatus } from '@prisma/client';
import { ErrorCode } from '../../common/constants/error-code';
import { BusinessException } from '../../common/exceptions/business.exception';
import { detectDependencyCycle, extractSubAgentIds } from '../../shared/utils/multi-agent.util';
import { PrismaService } from '../../database/prisma.service';

/**
 * 多 Agent 编排保存/发布校验：环检测 + 发布门禁。
 * 被 AgentService（create/update）与 PublishService（发布门禁）共用。
 */
@Injectable()
export class MultiAgentValidationService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 保存时校验：给定当前 Agent 的 mode + orchestration，构建引用图并检测环。
   * 只检查同工作区内存在的 Agent；缺失的引用交给 publish 门禁/运行时处理。
   */
  async assertNoCycle(params: {
    agentId: string;
    workspaceId: string;
    mode?: string;
    orchestration?: string | null;
  }): Promise<void> {
    if (params.mode !== 'multi' || !params.orchestration) return;

    const subIds = extractSubAgentIds(params.orchestration);
    if (subIds.includes(params.agentId)) {
      throw this.cycleError([params.agentId, params.agentId]);
    }
    if (subIds.length === 0) return;

    // 拉取第一层子 Agent 的编排；再做一层展开以覆盖 A→B→C→A 的多节点环。
    // 深度上限与运行时一致，避免无限递归。
    const graph = new Map<string, string[]>();
    graph.set(params.agentId, subIds);

    const uniqueIds = Array.from(new Set(subIds));
    const children = await this.prisma.agent.findMany({
      where: { id: { in: uniqueIds }, workspaceId: params.workspaceId },
      select: { id: true, mode: true, orchestration: true },
    });
    for (const child of children) {
      if (child.mode === 'multi' && child.orchestration) {
        graph.set(child.id, extractSubAgentIds(child.orchestration));
      } else {
        graph.set(child.id, []);
      }
    }

    const cycle = detectDependencyCycle(params.agentId, graph);
    if (cycle) throw this.cycleError(cycle);
  }

  /**
   * 发布门禁：校验编排引用的所有子 Agent 均已发布（ACTIVE + 有 currentVersion）。
   * 未发布的列出名称并阻断发布。
   */
  async assertSubAgentsPublished(params: {
    workspaceId: string;
    mode?: string | null;
    orchestration?: string | null;
  }): Promise<void> {
    if (params.mode !== 'multi' || !params.orchestration) return;

    const subIds = extractSubAgentIds(params.orchestration);
    if (subIds.length === 0) return;

    const uniqueIds = Array.from(new Set(subIds));
    const subs = await this.prisma.agent.findMany({
      where: { id: { in: uniqueIds }, workspaceId: params.workspaceId },
      select: { id: true, name: true, status: true, currentVersionId: true },
    });

    const found = new Map(subs.map((s) => [s.id, s]));
    const problems: string[] = [];
    for (const id of uniqueIds) {
      const sub = found.get(id);
      if (!sub) {
        problems.push(`${id}（不存在或不在同一工作区）`);
      } else if (sub.status !== AgentStatus.ACTIVE || !sub.currentVersionId) {
        problems.push(sub.name);
      }
    }

    if (problems.length > 0) {
      throw new BusinessException(
        `请先发布以下子 Agent 后再发布主控 Agent：${problems.join('、')}`,
        ErrorCode.BadRequest,
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  private cycleError(path: string[]): BusinessException {
    return new BusinessException(
      `Agent 循环依赖：${path.join(' → ')}，请断开其中一个引用`,
      ErrorCode.BadRequest,
      HttpStatus.BAD_REQUEST,
    );
  }
}
