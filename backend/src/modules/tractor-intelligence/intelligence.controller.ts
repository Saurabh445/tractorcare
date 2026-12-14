import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '../../generated/prisma/client.js';
import { CurrentAuth, Meta, Roles } from '../auth/auth.decorators.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { CorrectHoursDto, HoursDto, PageQueryDto, PartsQueryDto, RecordHoursDto, ServiceRecordDto } from './dto/intelligence.dto.js';
import { IntelligenceService } from './intelligence.service.js';

@ApiTags('customer')
@ApiBearerAuth()
@Roles(UserRole.CUSTOMER)
@Controller('customer/tractors/:id')
export class CustomerIntelligenceController {
  constructor(private readonly intelligence: IntelligenceService) {}

  @Get('profile')
  @ApiOperation({ summary: 'The technical profile of one of my tractors: specifications, oil and coolant, filters, reminders and service history' })
  profile(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.intelligence.customerProfile(auth, id);
  }

  @Put('hours')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Record the engine hours on the meter now',
    description:
      'Lower than the last reading: 422 ENGINE_HOURS_LOWER (correct that reading instead). An unusual rise: 422 HOURS_CONFIRM_REQUIRED with a warning; send again with confirm=true. The same clientRef again returns the saved reading with duplicate=true.',
  })
  hours(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RecordHoursDto, @Meta() meta: RequestMeta) {
    return this.intelligence.customerRecordsHours(auth, id, dto, meta);
  }

  @Get('hours')
  @ApiOperation({ summary: 'The current reading and every reading of this tractor, newest first (corrected and withdrawn ones are marked)' })
  hourHistory(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: PageQueryDto) {
    return this.intelligence.customerHourHistory(auth, id, q.page, q.pageSize);
  }

  @Post('hours/:readingId/correct')
  @HttpCode(200)
  @ApiOperation({ summary: 'Correct my latest reading. The wrong one is kept in the history, marked corrected.' })
  correctHours(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('readingId', ParseUUIDPipe) readingId: string, @Body() dto: CorrectHoursDto, @Meta() meta: RequestMeta) {
    return this.intelligence.customerCorrectsHours(auth, id, readingId, dto, meta);
  }

  @Post('hours/:readingId/photo')
  @HttpCode(200)
  @ApiConsumes('image/jpeg', 'image/png', 'image/webp')
  @ApiBody({ description: 'The photo of the hour meter (JPEG, PNG or WebP, at most 6 MB)', schema: { type: 'string', format: 'binary' } })
  @ApiOperation({ summary: 'Add a photo of the hour meter to a reading I gave (one per reading). Send the picture as the raw request body.' })
  meterPhoto(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('readingId', ParseUUIDPipe) readingId: string,
    @Body() body: unknown,
    @Headers('x-file-name') name: string | undefined,
    @Meta() meta: RequestMeta,
  ) {
    return this.intelligence.customerAddsMeterPhoto(auth, id, readingId, body, name, meta);
  }
}

@ApiTags('mechanic')
@ApiBearerAuth()
@Roles(UserRole.MECHANIC)
@Controller('mechanic')
export class MechanicIntelligenceController {
  constructor(private readonly intelligence: IntelligenceService) {}

  @Get('spare-parts')
  @ApiOperation({ summary: 'Find filters and parts: by part number, brand or model. With a model, only parts listed for it, each with how sure the match is.' })
  parts(@Query() query: PartsQueryDto) {
    return this.intelligence.findParts(query);
  }

  @Put('jobs/:id/tractor-hours')
  @HttpCode(200)
  @ApiOperation({ summary: 'Record the meter reading of the tractor on my job. It cannot be lower than the last reading.' })
  hours(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: HoursDto, @Meta() meta: RequestMeta) {
    return this.intelligence.mechanicRecordsHours(auth, id, dto.hours, meta);
  }

  @Post('jobs/:id/service-records')
  @ApiOperation({ summary: 'Record a component replaced or a routine job done on the tractor, so it shows in its history and starts the next reminder' })
  record(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ServiceRecordDto, @Meta() meta: RequestMeta) {
    return this.intelligence.mechanicAddsServiceRecord(auth, id, dto, meta);
  }
}
