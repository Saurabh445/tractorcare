import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentAuth, Meta, RequirePermissions } from '../auth/auth.decorators.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { PushService } from '../notifications/push.service.js';
import { CampaignsService } from './campaigns.service.js';
import { LookupService } from './lookup.service.js';
import { AudiencePreviewDto, CampaignDto, CampaignQueryDto, DismissDto, ReasonDto, RecipientsQueryDto, SearchDto, SuggestionIdsDto, SuggestionQueryDto, TractorSearchDto } from './messaging.dto.js';
import { SuggestionsService } from './suggestions.service.js';

/**
 * Smart recommendations and customer messages, for the admin dashboard. Reading needs `notifications.read`; writing,
 * scheduling, sending and cancelling need `notifications.send`; approving recommendations and maintenance suggestions
 * needs `notifications.approve`.
 */
@ApiTags('admin-messaging')
@ApiBearerAuth()
@Controller('admin/messaging')
export class AdminMessagingController {
  constructor(
    private readonly campaigns: CampaignsService,
    private readonly suggestions: SuggestionsService,
    private readonly lookup: LookupService,
    private readonly push: PushService,
  ) {}

  @Get('overview')
  @RequirePermissions('notifications.read')
  @ApiOperation({ summary: 'Messages by status, suggestions waiting, and the last 30 days of delivery to customers' })
  async overview() {
    return { ...(await this.lookup.overview()), pushEnabled: this.push.enabled };
  }

  // ------------------------------------------------------------------------------------------------- lookups

  @Get('tractors')
  @RequirePermissions('notifications.read', 'customers.read')
  @ApiOperation({ summary: 'Customer tractors by brand, model, variant, horsepower, year, or customer name / phone / registration' })
  tractors(@Query() q: TractorSearchDto) {
    return this.lookup.tractors(q);
  }

  @Get('customers')
  @RequirePermissions('notifications.read', 'customers.read')
  @ApiOperation({ summary: 'Customers by name or phone' })
  customers(@Query() q: SearchDto) {
    return this.lookup.customers(q.q);
  }

  @Get('parts')
  @RequirePermissions('notifications.read')
  @ApiOperation({ summary: 'Spare parts to recommend, with whether each is verified and how many models it is listed for' })
  parts(@Query() q: SearchDto) {
    return this.lookup.parts(q.q);
  }

  @Get('catalogue')
  @RequirePermissions('notifications.read')
  @ApiOperation({ summary: 'Brands, models and variants for the audience filters' })
  catalogue() {
    return this.lookup.catalogue();
  }

  @Post('audience/preview')
  @HttpCode(200)
  @RequirePermissions('notifications.read')
  @ApiOperation({ summary: 'Who an audience reaches: how many receive it, opted out, incompatible, not due; and a sample' })
  preview(@Body() dto: AudiencePreviewDto) {
    return this.campaigns.previewAudience(dto);
  }

  // ----------------------------------------------------------------------------------------------- campaigns

  @Get('campaigns')
  @RequirePermissions('notifications.read')
  @ApiOperation({ summary: 'Messages and recommendations, newest first, with delivery figures' })
  list(@Query() q: CampaignQueryDto) {
    return this.campaigns.list(q);
  }

  @Get('campaigns/:id')
  @RequirePermissions('notifications.read')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.detail(id);
  }

  @Get('campaigns/:id/deliveries')
  @RequirePermissions('notifications.read')
  @ApiOperation({ summary: 'Who received it: delivered, read, pressed, and what they pressed' })
  deliveries(@Param('id', ParseUUIDPipe) id: string, @Query() q: RecipientsQueryDto) {
    return this.campaigns.deliveries(id, q.page ?? 1, q.clickedOnly ?? false);
  }

  @Post('campaigns')
  @RequirePermissions('notifications.send')
  @ApiOperation({ summary: 'Create a draft message or recommendation' })
  create(@CurrentAuth() auth: AuthContext, @Body() dto: CampaignDto, @Meta() meta: RequestMeta) {
    return this.campaigns.create(dto, auth, meta);
  }

  @Patch('campaigns/:id')
  @RequirePermissions('notifications.send')
  @ApiOperation({ summary: 'Edit a draft, a waiting or a scheduled message (an approved recommendation goes back for approval)' })
  update(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CampaignDto, @Meta() meta: RequestMeta) {
    return this.campaigns.update(id, dto, auth, meta);
  }

  @Put('campaigns/:id/image')
  @HttpCode(200)
  @RequirePermissions('notifications.send')
  @ApiConsumes('image/jpeg', 'image/png', 'image/webp')
  @ApiBody({ description: 'The picture itself (JPEG, PNG or WebP, at most 6 MB)', schema: { type: 'string', format: 'binary' } })
  @ApiOperation({ summary: 'Set the picture shown with the message. Send the picture as the raw request body.' })
  image(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Headers('x-file-name') name: string | undefined, @Meta() meta: RequestMeta) {
    return this.campaigns.setImage(id, body, name, auth, meta);
  }

  @Delete('campaigns/:id/image')
  @RequirePermissions('notifications.send')
  removeImage(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.campaigns.removeImage(id, auth, meta);
  }

  @Post('campaigns/:id/send')
  @HttpCode(200)
  @RequirePermissions('notifications.send')
  @ApiOperation({ summary: 'Send or schedule a draft (a recommendation goes for approval first)' })
  send(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.campaigns.submit(id, auth, meta);
  }

  @Post('campaigns/:id/approve')
  @HttpCode(200)
  @RequirePermissions('notifications.approve')
  @ApiOperation({ summary: 'Approve a recommendation: it is sent at its time (or now)' })
  approve(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.campaigns.approve(id, auth, meta);
  }

  @Post('campaigns/:id/reject')
  @HttpCode(200)
  @RequirePermissions('notifications.approve')
  @ApiOperation({ summary: 'Return a recommendation to draft, with a reason' })
  reject(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @Meta() meta: RequestMeta) {
    return this.campaigns.reject(id, dto.reason, auth, meta);
  }

  @Post('campaigns/:id/cancel')
  @HttpCode(200)
  @RequirePermissions('notifications.send')
  @ApiOperation({ summary: 'Cancel a message before it is sent (or the future runs of a recurring one)' })
  cancel(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @Meta() meta: RequestMeta) {
    return this.campaigns.cancel(id, dto.reason, auth, meta);
  }

  @Post('run-due')
  @HttpCode(200)
  @RequirePermissions('notifications.send')
  @ApiOperation({ summary: 'Send every scheduled message whose time has come now (the scheduler does this every 30 s)' })
  runDue() {
    return this.campaigns.runDue();
  }

  // --------------------------------------------------------------------------------------------- suggestions

  @Get('suggestions')
  @RequirePermissions('notifications.read')
  @ApiOperation({ summary: 'Maintenance that has fallen due on customer tractors, found by the scan' })
  listSuggestions(@Query() q: SuggestionQueryDto) {
    return this.suggestions.list(q.status ?? 'PENDING', q.page ?? 1);
  }

  @Post('suggestions/scan')
  @HttpCode(200)
  @RequirePermissions('notifications.send')
  @ApiOperation({ summary: 'Run the maintenance scan now (it also runs on its own every few hours)' })
  scan() {
    return this.suggestions.scan();
  }

  @Post('suggestions/approve')
  @HttpCode(200)
  @RequirePermissions('notifications.approve')
  @ApiOperation({ summary: 'Send the chosen maintenance reminders to their customers' })
  approveSuggestions(@CurrentAuth() auth: AuthContext, @Body() dto: SuggestionIdsDto, @Meta() meta: RequestMeta) {
    return this.suggestions.approve(dto.ids, auth, meta);
  }

  @Post('suggestions/dismiss')
  @HttpCode(200)
  @RequirePermissions('notifications.approve')
  @ApiOperation({ summary: 'Do not send the chosen suggestions' })
  dismiss(@CurrentAuth() auth: AuthContext, @Body() dto: DismissDto, @Meta() meta: RequestMeta) {
    return this.suggestions.dismiss(dto.ids, dto.reason, auth, meta);
  }
}
