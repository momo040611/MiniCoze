import { HttpStatus, Injectable } from '@nestjs/common';
import type { AgentVariable } from '@prisma/client';
import { ErrorCode } from '../../common/constants/error-code';
import { BusinessException } from '../../common/exceptions/business.exception';
import { PrismaService } from '../../database/prisma.service';
import type { AgentVariableDefinition } from '../../shared/types/agent';
import { WorkspaceAccessService } from '../workspace/workspace-access.service';
import type { ReplaceAgentVariablesDto } from './dto/agent-variable.dto';

export interface AgentVariableResponseDto {
  id: string;
  name: string;
  type: string;
  defaultValue: string | null;
  scope: string;
  description: string | null;
}

@Injectable()
export class AgentVariableService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceAccessService: WorkspaceAccessService,
  ) {}

  async listForAgent(
    userId: string,
    agentId: string,
  ): Promise<AgentVariableResponseDto[]> {
    const agent = await this.findAgentOrThrow(agentId);
    await this.workspaceAccessService.ensureMember(userId, agent.workspaceId);
    const rows = await this.prisma.agentVariable.findMany({
      where: { agentId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => this.toResponse(row));
  }

  async replaceForAgent(
    userId: string,
    agentId: string,
    dto: ReplaceAgentVariablesDto,
  ): Promise<AgentVariableResponseDto[]> {
    const agent = await this.findAgentOrThrow(agentId);
    await this.workspaceAccessService.ensureCanManage(userId, agent.workspaceId);

    const seen = new Set<string>();
    const normalized = (dto.variables ?? []).map((item) => {
      const name = item.name.trim();
      if (!name) {
        throw new BusinessException(
          '变量名不能为空',
          ErrorCode.BadRequest,
          HttpStatus.BAD_REQUEST,
        );
      }
      if (seen.has(name)) {
        throw new BusinessException(
          `变量名重复：${name}`,
          ErrorCode.BadRequest,
          HttpStatus.BAD_REQUEST,
        );
      }
      seen.add(name);
      return {
        agentId,
        name,
        type: item.type ?? 'text',
        defaultValue: item.defaultValue ?? null,
        scope: item.scope?.trim() || 'agent',
        description: item.description?.trim() || null,
      };
    });

    const saved = await this.prisma.$transaction(async (tx) => {
      await tx.agentVariable.deleteMany({ where: { agentId } });
      const rows: AgentVariable[] = [];
      for (const data of normalized) {
        rows.push(await tx.agentVariable.create({ data }));
      }
      return rows;
    });

    return saved.map((row) => this.toResponse(row));
  }

  /** 运行时读取：调用方已完成鉴权（AgentRuntime 仅处理可运行 Agent）。 */
  async listRuntimeVariables(
    agentId: string,
  ): Promise<AgentVariableDefinition[]> {
    const rows = await this.prisma.agentVariable.findMany({
      where: { agentId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      type: row.type,
      defaultValue: row.defaultValue,
      scope: row.scope,
      description: row.description,
    }));
  }

  private async findAgentOrThrow(agentId: string) {
    const agent = await this.prisma.agent.findUnique({
      where: { id: agentId },
    });
    if (!agent) {
      throw new BusinessException(
        'Agent 不存在',
        ErrorCode.NotFound,
        HttpStatus.NOT_FOUND,
      );
    }
    return agent;
  }

  private toResponse(row: AgentVariable): AgentVariableResponseDto {
    return {
      id: row.id,
      name: row.name,
      type: row.type,
      defaultValue: row.defaultValue,
      scope: row.scope,
      description: row.description,
    };
  }
}
