import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import { CurrentAuth, Meta, RequirePermissions } from '../auth/auth.decorators.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { AdminCorrectReadingDto, ReviewNoteDto, UsageFiltersDto, UsageTractorsQueryDto, UsageTrendsQueryDto, VerifyReadingDto } from './dto/usage.dto.js';
import { UsageAnalyticsService } from './usage-analytics.service.js';

/**
 * Tractor usage analytics. Aggregates (no names or phone numbers) need `reports.view`; anything that lists customers needs
 * `customers.read` as well; changing a reading needs `usage.manage`.
 */
@ApiTags('admin-usage-analytics')
@ApiBearerAuth()
@Controller('admin/usage-analytics')
export class UsageAnalyticsController {
  constructor(private readonly usage: UsageAnalyticsService) {}

  @Get('options')
  @RequirePermissions('reports.view')
  @ApiOperation({ summary: 'The values the filters can offer (only those on registered tractors), the range settings and the newest reading time' })
  options() {
    return this.usage.options();
  }

  @Get('overview')
  @RequirePermissions('reports.view')
  @ApiOperation({ summary: 'Headline figures, one point per tractor, and engine hours by brand, model, horsepower, range, place and reading age' })
  overview(@Query() f: UsageFiltersDto, @CurrentAuth() auth: AuthContext) {
    // Owner names and places on the chart's points only for those who may see customers.
    return this.usage.overview(f, auth.role === 'SUPER_ADMIN' || auth.permissions.has('customers.read'));
  }

  @Get('period-summary')
  @RequirePermissions('reports.view')
  @ApiOperation({ summary: 'For a reporting period: tractors registered in it, with a reading in it, updated in it, and not updated in it (four separate counts)' })
  periodSummary(@Query() f: UsageFiltersDto) {
    return this.usage.periodSummary(f);
  }

  @Get('service')
  @RequirePermissions('reports.view')
  @ApiOperation({ summary: 'Service history, parts and maintenance against engine hours' })
  service(@Query() f: UsageFiltersDto) {
    return this.usage.service(f);
  }

  @Get('trends')
  @RequirePermissions('reports.view')
  @ApiOperation({ summary: 'Hour-meter readings over calendar time: updates per period, recorded differences, estimated hours a day, tractors not updated' })
  trends(@Query() q: UsageTrendsQueryDto) {
    return this.usage.trends(q);
  }

  @Get('tractors')
  @RequirePermissions('reports.view', 'customers.read')
  @ApiOperation({ summary: 'The filtered tractors with their owners, a page at a time' })
  tractors(@Query() q: UsageTractorsQueryDto) {
    return this.usage.tractors(q);
  }

  @Get('tractors/ids')
  @RequirePermissions('reports.view', 'customers.read')
  @ApiOperation({ summary: 'Every tractor matching the filters (at most 5,000): ids, names and owners, for "select all matching"' })
  tractorIds(@Query() q: UsageTractorsQueryDto) {
    return this.usage.tractorIds(q);
  }

  @Get('tractors.csv')
  @RequirePermissions('reports.view', 'customers.read')
  @Header('content-type', 'text/csv; charset=utf-8')
  @Header('content-disposition', 'attachment; filename="tractor-usage.csv"')
  @ApiProduces('text/csv')
  @ApiOperation({ summary: 'The filtered tractors as CSV (at most 10,000 rows). Recorded in the audit log.' })
  tractorsCsv(@Query() q: UsageTractorsQueryDto, @CurrentAuth() auth: AuthContext, @Meta() meta: RequestMeta) {
    return this.usage.tractorsCsv(q, auth, meta);
  }

  @Get('tractors/:id')
  @RequirePermissions('reports.view', 'customers.read')
  @ApiOperation({ summary: 'One tractor: owner, every reading (with corrections), intervals, maintenance, services, parts and bookings' })
  tractor(@Param('id', ParseUUIDPipe) id: string) {
    return this.usage.tractor(id);
  }

  @Post('readings/:id/correct')
  @HttpCode(200)
  @RequirePermissions('usage.manage')
  @ApiOperation({ summary: 'Replace a wrong reading with the right figure. The wrong one is kept, marked corrected.' })
  correct(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AdminCorrectReadingDto, @Meta() meta: RequestMeta) {
    return this.usage.correct(auth, id, dto, meta);
  }

  @Post('readings/:id/void')
  @HttpCode(200)
  @RequirePermissions('usage.manage')
  @ApiOperation({ summary: 'Withdraw a reading that cannot be right (kept in the history, no longer counted)' })
  void(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewNoteDto, @Meta() meta: RequestMeta) {
    return this.usage.void(auth, id, dto.reason, meta);
  }

  @Post('readings/:id/verify')
  @HttpCode(200)
  @RequirePermissions('usage.manage')
  @ApiOperation({ summary: 'Confirm a reading is right; clears it from the review list' })
  verify(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VerifyReadingDto, @Meta() meta: RequestMeta) {
    return this.usage.verify(auth, id, dto.note, meta);
  }
}
