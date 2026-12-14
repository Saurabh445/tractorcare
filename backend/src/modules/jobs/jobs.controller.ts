import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '../../generated/prisma/client.js';
import { CurrentAuth, Meta, RequirePermissions, Roles } from '../auth/auth.decorators.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { BookingListQueryDto } from '../bookings/dto/bookings.dto.js';
import { AddPartDto, ArrivedDto, CompleteJobDto, ConfirmVisitDto, DecideEstimateDto, InspectionDto, LiveLocationDto, OverrideCompleteDto, ProgressNoteDto, RejectJobDto, SubmitEstimateDto, WorkDoneDto } from './dto/jobs.dto.js';
import { BookingPhotosService } from './booking-photos.service.js';
import { EstimatesService } from './estimates.service.js';
import { JobsService } from './jobs.service.js';

@ApiTags('mechanic-jobs')
@ApiBearerAuth()
@Roles(UserRole.MECHANIC)
@Controller('mechanic/jobs')
export class MechanicJobsController {
  constructor(
    private readonly jobs: JobsService,
    private readonly estimates: EstimatesService,
    private readonly photos: BookingPhotosService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'My jobs. scope=active (default) or history.' })
  list(@CurrentAuth() auth: AuthContext, @Query() query: BookingListQueryDto) {
    return this.jobs.list(auth, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One of my jobs. The customer phone is included once the job is mine.' })
  detail(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.detail(auth, id);
  }

  @Post(':id/confirm')
  @HttpCode(200)
  @ApiOperation({ summary: 'I have spoken to the customer and the visit is confirmed' })
  confirm(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ConfirmVisitDto, @Meta() meta: RequestMeta) {
    return this.jobs.confirmWithCustomer(auth, id, dto.note, meta);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @ApiOperation({ summary: 'I cannot take this job (only before I set off). Needs a reason; the booking returns to the admin queue' })
  reject(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RejectJobDto, @Meta() meta: RequestMeta) {
    return this.jobs.rejectAssignment(auth, id, dto.reason, meta);
  }

  @Post(':id/en-route')
  @HttpCode(200)
  @ApiOperation({ summary: 'I am on my way' })
  enRoute(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.jobs.enRoute(auth, id, meta);
  }

  @Put(':id/location')
  @HttpCode(200)
  @ApiOperation({ summary: 'Where I am now, while on the way (latest point only; the customer sees it on a map). 409 LOCATION_NOT_NEEDED at any other stage.' })
  location(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: LiveLocationDto) {
    return this.jobs.liveLocation(auth, id, dto);
  }

  @Post(':id/arrived')
  @HttpCode(200)
  @ApiOperation({ summary: 'I have reached the tractor' })
  arrived(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ArrivedDto, @Meta() meta: RequestMeta) {
    return this.jobs.arrived(auth, id, dto, meta);
  }

  @Post(':id/inspection/start')
  @HttpCode(200)
  @ApiOperation({ summary: 'I am starting the inspection of the tractor' })
  startInspection(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.jobs.startInspection(auth, id, meta);
  }

  @Put(':id/inspection')
  @ApiOperation({ summary: 'Record what the inspection found: a summary and the faulty components. Saving again replaces it.' })
  saveInspection(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: InspectionDto, @Meta() meta: RequestMeta) {
    return this.estimates.saveInspection(auth, id, dto, meta);
  }

  @Post(':id/estimate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Send the customer an estimate (labour, parts, other). The job pauses until they answer.' })
  estimate(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SubmitEstimateDto, @Meta() meta: RequestMeta) {
    return this.estimates.submit(auth, id, dto, meta);
  }

  @Post(':id/photos')
  @HttpCode(200)
  @ApiConsumes('image/jpeg', 'image/png', 'image/webp')
  @ApiBody({ description: 'The picture itself (JPEG, PNG or WebP, at most 6 MB)', schema: { type: 'string', format: 'binary' } })
  @ApiOperation({ summary: 'Add a picture to my job. Query: purpose = BEFORE | INSPECTION | PROGRESS | AFTER (open stages are listed on the job as photoPurposes), caption = optional short text. Send the picture as the raw request body.' })
  photo(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('purpose') purpose: string | undefined,
    @Query('caption') caption: string | undefined,
    @Body() body: unknown,
    @Headers('x-file-name') name: string | undefined,
    @Meta() meta: RequestMeta,
  ) {
    return this.photos.addAsMechanic(auth, id, purpose, body, name, caption, meta);
  }

  @Post(':id/progress')
  @HttpCode(200)
  @ApiOperation({ summary: 'A short progress update the customer and admin can read' })
  progress(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ProgressNoteDto, @Meta() meta: RequestMeta) {
    return this.estimates.addProgress(auth, id, dto.note, meta);
  }

  @Post(':id/start')
  @HttpCode(200)
  @ApiOperation({ summary: 'Start the work' })
  start(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.jobs.start(auth, id, meta);
  }

  @Post(':id/parts')
  @HttpCode(200)
  @ApiOperation({ summary: 'Propose a part that was not in the quote. The customer must approve it before it is billed.' })
  addPart(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddPartDto, @Meta() meta: RequestMeta) {
    return this.jobs.addPart(auth, id, dto, meta);
  }

  @Post(':id/work-done')
  @HttpCode(200)
  @ApiOperation({ summary: 'The work is finished: describe it. The customer receives a completion code.' })
  workDone(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: WorkDoneDto, @Meta() meta: RequestMeta) {
    return this.jobs.workDone(auth, id, dto, meta);
  }

  @Post(':id/reissue-code')
  @HttpCode(200)
  @ApiOperation({ summary: 'Issue the customer a new completion code' })
  reissue(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.jobs.reissueCode(auth, id, meta);
  }

  @Post(':id/complete')
  @HttpCode(200)
  @ApiOperation({ summary: 'Complete the job with the code the customer read out. Issues the invoice.' })
  complete(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CompleteJobDto, @Meta() meta: RequestMeta) {
    return this.jobs.complete(auth, id, dto.code, meta);
  }
}

@ApiTags('customer-approvals')
@ApiBearerAuth()
@Roles(UserRole.CUSTOMER)
@Controller('bookings/:id/parts')
export class CustomerPartsController {
  constructor(private readonly jobs: JobsService) {}

  @Post(':partId/approve')
  @HttpCode(200)
  @ApiOperation({ summary: 'Approve an extra part the mechanic proposed' })
  approve(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('partId', ParseUUIDPipe) partId: string, @Meta() meta: RequestMeta) {
    return this.jobs.decidePart(auth, id, partId, true, meta);
  }

  @Post(':partId/reject')
  @HttpCode(200)
  @ApiOperation({ summary: 'Decline an extra part the mechanic proposed' })
  reject(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('partId', ParseUUIDPipe) partId: string, @Meta() meta: RequestMeta) {
    return this.jobs.decidePart(auth, id, partId, false, meta);
  }
}

@ApiTags('admin-bookings')
@ApiBearerAuth()
@Controller('admin/bookings')
export class AdminJobsController {
  constructor(private readonly jobs: JobsService) {}

  @Post(':id/complete-override')
  @HttpCode(200)
  @RequirePermissions('bookings.manage')
  @ApiOperation({ summary: 'Complete a finished job whose customer code cannot be used. Always audited.' })
  override(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OverrideCompleteDto, @Meta() meta: RequestMeta) {
    return this.jobs.overrideComplete(auth, id, dto.reason, meta);
  }
}

@ApiTags('customer-approvals')
@ApiBearerAuth()
@Roles(UserRole.CUSTOMER)
@Controller('bookings/:id/estimates')
export class CustomerEstimatesController {
  constructor(private readonly estimates: EstimatesService) {}

  @Post(':quotationId/approve')
  @HttpCode(200)
  @ApiOperation({ summary: 'Approve the mechanic\'s estimate. Work starts (or resumes).' })
  approve(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('quotationId', ParseUUIDPipe) quotationId: string, @Body() dto: DecideEstimateDto, @Meta() meta: RequestMeta) {
    return this.estimates.decide(auth, id, quotationId, true, dto.reason, meta);
  }

  @Post(':quotationId/reject')
  @HttpCode(200)
  @ApiOperation({ summary: 'Decline the mechanic\'s estimate. The mechanic can send a revised one.' })
  reject(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('quotationId', ParseUUIDPipe) quotationId: string, @Body() dto: DecideEstimateDto, @Meta() meta: RequestMeta) {
    return this.estimates.decide(auth, id, quotationId, false, dto.reason, meta);
  }
}

@ApiTags('customer-photos')
@ApiBearerAuth()
@Roles(UserRole.CUSTOMER)
@Controller('bookings/:id/photos')
export class CustomerPhotosController {
  constructor(private readonly photos: BookingPhotosService) {}

  @Post()
  @HttpCode(200)
  @ApiConsumes('image/jpeg', 'image/png', 'image/webp')
  @ApiBody({ description: 'The picture itself (JPEG, PNG or WebP, at most 6 MB)', schema: { type: 'string', format: 'binary' } })
  @ApiOperation({ summary: 'Add a picture of the problem to my booking. Query: caption = optional short text. Send the picture as the raw request body.' })
  add(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('caption') caption: string | undefined,
    @Body() body: unknown,
    @Headers('x-file-name') name: string | undefined,
    @Meta() meta: RequestMeta,
  ) {
    return this.photos.addAsCustomer(auth, id, body, name, caption, meta);
  }
}
