import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiQuery, ApiTags } from '@nestjs/swagger';
import { IsEnum, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { Roles } from '../auth/auth.decorators';
import { AuditKind } from './audit-event.entity';
import { AuditService } from './audit.service';

class AuditQuery {
  @IsOptional()
  @IsEnum(AuditKind)
  kind?: AuditKind;

  @IsOptional()
  @IsUUID()
  walletId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number = 100;
}

@ApiTags('Journal')
@Controller('audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @Roles('treasurer', 'admin')
  @ApiQuery({ name: 'kind', enum: AuditKind, required: false })
  @ApiOkResponse({ description: 'Vérifications et refus automatiques, les plus récents d’abord' })
  list(@Query() query: AuditQuery) {
    return this.audit.list({ kind: query.kind, walletId: query.walletId, limit: query.limit ?? 100 });
  }
}
