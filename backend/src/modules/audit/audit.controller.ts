import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsISO8601, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { decodeCursor, olderThan, toPage } from '../../common/pagination/cursor.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { RequirePermissions } from '../auth/auth.decorators.js';

export class AuditLogQueryDto {
  @ApiPropertyOptional({ description: 'e.g. platform_setting, user, admin_role' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  entityType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  entityId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  actorUserId?: string;

  @ApiPropertyOptional({ description: 'Exact action, e.g. settings.update' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  action?: string;

  @ApiPropertyOptional({ description: 'Inclusive lower bound, ISO 8601' })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({ description: 'Exclusive upper bound, ISO 8601' })
  @IsOptional()
  @IsISO8601()
  to?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ description: 'The nextCursor of the previous page' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  cursor?: string;
}

export class AuditActorDto {
  @ApiProperty() id!: string;
  @ApiPropertyOptional({ nullable: true }) email!: string | null;
  @ApiProperty() role!: string;
}

export class AuditLogEntryDto {
  @ApiProperty() id!: string;
  @ApiProperty() createdAt!: string;
  @ApiProperty() action!: string;
  @ApiProperty() entityType!: string;
  @ApiProperty() entityId!: string;
  @ApiProperty({ description: 'CUSTOMER, MECHANIC, ADMIN, SUPER_ADMIN or SYSTEM' }) actorRole!: string;
  @ApiPropertyOptional({ type: AuditActorDto, nullable: true }) actor!: AuditActorDto | null;
  @ApiPropertyOptional({ nullable: true, type: 'object', additionalProperties: true }) before!: unknown;
  @ApiPropertyOptional({ nullable: true, type: 'object', additionalProperties: true }) after!: unknown;
  @ApiPropertyOptional({ nullable: true }) requestId!: string | null;
  @ApiPropertyOptional({ nullable: true }) ip!: string | null;
}

export class AuditLogPageDto {
  @ApiProperty({ type: [AuditLogEntryDto] }) items!: AuditLogEntryDto[];
  @ApiPropertyOptional({ nullable: true, description: 'null on the last page' }) nextCursor!: string | null;
}

@ApiTags('audit')
@ApiBearerAuth()
@Controller('admin/audit-logs')
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @RequirePermissions('audit.read')
  @ApiOperation({ summary: 'Audit trail, newest first, filterable and paged' })
  @ApiOkResponse({ type: AuditLogPageDto })
  async list(@Query() query: AuditLogQueryDto): Promise<AuditLogPageDto> {
    const limit = query.limit ?? 50;
    const rows = await this.prisma.auditLog.findMany({
      where: {
        entityType: query.entityType,
        entityId: query.entityId,
        actorUserId: query.actorUserId,
        action: query.action,
        createdAt: {
          ...(query.from ? { gte: new Date(query.from) } : {}),
          ...(query.to ? { lt: new Date(query.to) } : {}),
        },
        ...(query.cursor ? olderThan(decodeCursor(query.cursor)) : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: { actorUser: { select: { id: true, email: true, role: true } } },
    });

    const page = toPage(rows, limit);
    return {
      items: page.items.map((row) => ({
        id: row.id,
        createdAt: row.createdAt.toISOString(),
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        actorRole: row.actorRole,
        actor: row.actorUser
          ? { id: row.actorUser.id, email: row.actorUser.email, role: row.actorUser.role }
          : null,
        before: row.beforeState,
        after: row.afterState,
        requestId: row.requestId,
        ip: row.ip,
      })),
      nextCursor: page.nextCursor,
    };
  }
}
