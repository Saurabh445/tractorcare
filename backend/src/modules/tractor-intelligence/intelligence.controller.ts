import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '../../generated/prisma/client.js';
import { CurrentAuth, Meta, Roles } from '../auth/auth.decorators.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { HoursDto, PartsQueryDto, ServiceRecordDto } from './dto/intelligence.dto.js';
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
  @ApiOperation({ summary: 'Update the engine hours on the meter. It cannot be lower than the last reading.' })
  hours(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: HoursDto, @Meta() meta: RequestMeta) {
    return this.intelligence.customerRecordsHours(auth, id, dto.hours, meta);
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
