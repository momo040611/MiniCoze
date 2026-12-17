import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { KnowledgeBaseType } from '@prisma/client';

export class KnowledgeBaseResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  workspaceId!: string;

  @ApiProperty()
  creatorId!: string;

  @ApiProperty()
  name!: string;

  @ApiPropertyOptional()
  description!: string | null;

  @ApiProperty({ enum: KnowledgeBaseType, description: '知识库类型' })
  kbType!: KnowledgeBaseType;

  @ApiProperty({ description: '是否启用（status === ACTIVE）' })
  enabled!: boolean;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;
}
