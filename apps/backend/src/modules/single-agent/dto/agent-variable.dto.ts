import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export const AGENT_VARIABLE_TYPES = ['text', 'number', 'boolean'] as const;
export const AGENT_VARIABLE_NAME_PATTERN =
  /^[A-Za-z_\u4e00-\u9fa5][A-Za-z0-9_\u4e00-\u9fa5]*$/;

export class AgentVariableItemDto {
  @ApiProperty({ example: 'user_name', description: '变量名，用于 {{变量名}} 引用' })
  @IsString()
  @MaxLength(50)
  @Matches(AGENT_VARIABLE_NAME_PATTERN, {
    message: '变量名需以字母、中文或下划线开头，仅包含字母、数字、中文、下划线',
  })
  name!: string;

  @ApiPropertyOptional({ enum: AGENT_VARIABLE_TYPES, default: 'text' })
  @IsOptional()
  @IsIn(AGENT_VARIABLE_TYPES as unknown as string[])
  type?: string;

  @ApiPropertyOptional({ example: '默认值' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  defaultValue?: string;

  @ApiPropertyOptional({ default: 'agent' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  scope?: string;

  @ApiPropertyOptional({ example: '用户称呼' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class ReplaceAgentVariablesDto {
  @ApiProperty({ type: [AgentVariableItemDto] })
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => AgentVariableItemDto)
  variables!: AgentVariableItemDto[];
}
