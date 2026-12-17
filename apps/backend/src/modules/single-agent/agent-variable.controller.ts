import {
  Body,
  Controller,
  Get,
  Param,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUserInfo } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { CurrentUser } from '../../shared/types/current-user.type';
import { AgentVariableService } from './agent-variable.service';
import { ReplaceAgentVariablesDto } from './dto/agent-variable.dto';

@ApiTags('agent-variables')
@Controller('agents/:agentId/variables')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class AgentVariableController {
  constructor(private readonly agentVariableService: AgentVariableService) {}

  @Get()
  @ApiOperation({ summary: '获取 Agent 变量列表' })
  list(
    @CurrentUserInfo() currentUser: CurrentUser,
    @Param('agentId') agentId: string,
  ) {
    return this.agentVariableService.listForAgent(currentUser.id, agentId);
  }

  @Put()
  @ApiOperation({ summary: '全量替换 Agent 变量' })
  replace(
    @CurrentUserInfo() currentUser: CurrentUser,
    @Param('agentId') agentId: string,
    @Body() dto: ReplaceAgentVariablesDto,
  ) {
    return this.agentVariableService.replaceForAgent(
      currentUser.id,
      agentId,
      dto,
    );
  }
}
