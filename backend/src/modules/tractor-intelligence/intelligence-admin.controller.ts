import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseEnumPipe, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentAuth, Meta, RequirePermissions } from '../auth/auth.decorators.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import {
  CreateModelDto,
  ENTITY_KINDS,
  FiltersQueryDto,
  FluidsQueryDto,
  ImportsQueryDto,
  ImportUploadQueryDto,
  IssuesQueryDto,
  LinkModelDto,
  ModelsQueryDto,
  ReferenceDto,
  SeriesQueryDto,
  SetScheduleDto,
  UnmappedQueryDto,
  UnverifyDto,
  UpdateCapacityDto,
  UpdateFilterDto,
  UpdateReferenceDto,
  UpdateSeriesDto,
  VerifyDto,
  type EntityKind,
} from './dto/admin.dto.js';
import { MAINTENANCE_TASKS, PartsQueryDto, type MaintenanceTaskName } from './dto/intelligence.dto.js';
import { IntelligenceAdminService } from './intelligence-admin.service.js';
import { IntelligenceService } from './intelligence.service.js';

const kindPipe = new ParseEnumPipe(Object.fromEntries(ENTITY_KINDS.map((k) => [k, k])));
const sidePipe = new ParseEnumPipe({ filter: 'filter', fluid: 'fluid' });
const taskPipe = new ParseEnumPipe(Object.fromEntries(MAINTENANCE_TASKS.map((t) => [t, t])));
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

@ApiTags('admin-tractor-intelligence')
@ApiBearerAuth()
@Controller('admin/intelligence')
export class AdminIntelligenceController {
  constructor(
    private readonly admin: IntelligenceAdminService,
    private readonly intelligence: IntelligenceService,
  ) {}

  // ---------------------------------------------------------------------------------------------------- overview

  @Get('summary')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'Counts of everything imported, how much is verified, what still needs a decision, and the last import' })
  summary() {
    return this.admin.summary();
  }

  // ------------------------------------------------------------------------------------------- series and models

  @Get('series')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'Product series, searchable and filterable, with horsepower range and drive types' })
  series(@Query() q: SeriesQueryDto) {
    return this.admin.listSeries(q);
  }

  @Patch('series/:id')
  @HttpCode(200)
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Edit a series (horsepower range, drive types, segment, active). Editing a verified series puts it back to "needs review".' })
  updateSeries(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSeriesDto, @Meta() meta: RequestMeta) {
    return this.admin.updateSeries(id, dto, auth, meta);
  }

  @Get('models')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'Models with their series, source and verification, searchable and filterable' })
  models(@Query() q: ModelsQueryDto) {
    return this.admin.listModels(q);
  }

  @Post('models')
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Add a model (with a "Standard" variant). Rows that named it are tied to it straight away.' })
  createModel(@CurrentAuth() auth: AuthContext, @Body() dto: CreateModelDto, @Meta() meta: RequestMeta) {
    return this.admin.createModel(dto, auth, meta);
  }

  @Get('models/:id/profile')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'What a customer or mechanic is shown for this model: specifications, oil and coolant, compatible filters' })
  modelProfile(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.modelProfile(id);
  }

  @Get('tractors/:id/profile')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'The full profile of a registered tractor, as its owner and its mechanic see it' })
  tractorProfile(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.tractorProfile(id);
  }

  // ------------------------------------------------------------------------------------------------------ filters

  @Get('parts')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'The spare-parts finder, as mechanics use it' })
  parts(@Query() q: PartsQueryDto) {
    return this.intelligence.findParts(q);
  }

  @Get('filters')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'Filter and kit rows: search by part number, brand or model; filter by category, verification, unmatched models' })
  filters(@Query() q: FiltersQueryDto) {
    return this.admin.listFilters(q);
  }

  @Get('filters/:id')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'One filter row: the original cells, every part number, and which models it is tied to and how surely' })
  filter(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.filterDetail(id);
  }

  @Patch('filters/:id')
  @HttpCode(200)
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Edit price, notes, service interval or switch a filter row off' })
  updateFilter(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateFilterDto, @Meta() meta: RequestMeta) {
    return this.admin.updateFilter(id, dto, auth, meta);
  }

  @Post('filters/:id/references')
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Add an OEM, aftermarket or interchange part number to a filter row' })
  addReference(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReferenceDto, @Meta() meta: RequestMeta) {
    return this.admin.addReference(id, dto, auth, meta);
  }

  @Patch('references/:id')
  @HttpCode(200)
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Correct a part number' })
  updateReference(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateReferenceDto, @Meta() meta: RequestMeta) {
    return this.admin.updateReference(id, dto, auth, meta);
  }

  @Delete('references/:id')
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Remove a part number' })
  deleteReference(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.admin.deleteReference(id, auth, meta);
  }

  // ------------------------------------------------------------------------------------------------------- fluids

  @Get('fluids')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'Oil and coolant rows with their capacities, grades and intervals' })
  fluids(@Query() q: FluidsQueryDto) {
    return this.admin.listFluids(q);
  }

  @Get('fluids/:id')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'Which models an oil and coolant row is tied to and how surely' })
  fluid(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.fluidDetail(id);
  }

  @Patch('fluid-lines/:id')
  @HttpCode(200)
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Correct the grade, quantity or interval of one fluid line' })
  updateCapacity(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCapacityDto, @Meta() meta: RequestMeta) {
    return this.admin.updateCapacity(id, dto, auth, meta);
  }

  // ---------------------------------------------------------------------------------------------------- schedules

  @Get('schedules')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'The general service intervals, and which jobs have none yet (general inspection is one of them)' })
  schedules() {
    return this.admin.listSchedules();
  }

  @Put('schedules/:task')
  @HttpCode(200)
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Set the general interval of a job. This is how the general inspection interval is decided.' })
  setSchedule(@CurrentAuth() auth: AuthContext, @Param('task', taskPipe) task: MaintenanceTaskName, @Body() dto: SetScheduleDto, @Meta() meta: RequestMeta) {
    return this.admin.setSchedule(task, dto, auth, meta);
  }

  // --------------------------------------------------------------------------------------- fitments and unmapped

  @Get('unmapped')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'Models named in the imported lists that are not in the catalogue: tie them to a model or add the model' })
  unmapped(@Query() q: UnmappedQueryDto) {
    return this.admin.unmapped(q);
  }

  @Post('unmapped/:kind/:fitmentId/link')
  @HttpCode(200)
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Tie an unmatched model name to a catalogue model by hand (the link survives later imports)' })
  link(@CurrentAuth() auth: AuthContext, @Param('kind', sidePipe) kind: 'filter' | 'fluid', @Param('fitmentId', ParseUUIDPipe) fitmentId: string, @Body() dto: LinkModelDto, @Meta() meta: RequestMeta) {
    return this.admin.link(kind, fitmentId, dto, auth, meta);
  }

  @Post('fitments/:kind/:ownerId')
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Say that a filter row or an oil and coolant row applies to one more model' })
  addFitment(@CurrentAuth() auth: AuthContext, @Param('kind', sidePipe) kind: 'filter' | 'fluid', @Param('ownerId', ParseUUIDPipe) ownerId: string, @Body() dto: LinkModelDto, @Meta() meta: RequestMeta) {
    return this.admin.addFitment(kind, ownerId, dto, auth, meta);
  }

  @Delete('fitments/:kind/:fitmentId')
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Remove one model from a filter row or an oil and coolant row' })
  removeFitment(@CurrentAuth() auth: AuthContext, @Param('kind', sidePipe) kind: 'filter' | 'fluid', @Param('fitmentId', ParseUUIDPipe) fitmentId: string, @Meta() meta: RequestMeta) {
    return this.admin.removeFitment(kind, fitmentId, auth, meta);
  }

  // ------------------------------------------------------------------------------------------------ verification

  @Post(':kind/:id/verify')
  @HttpCode(200)
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Mark a record as checked against the manufacturer\'s documents. The note (what it was checked against) is required.' })
  verify(@CurrentAuth() auth: AuthContext, @Param('kind', kindPipe) kind: EntityKind, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VerifyDto, @Meta() meta: RequestMeta) {
    return this.admin.verify(kind, id, dto.note, auth, meta);
  }

  @Post(':kind/:id/unverify')
  @HttpCode(200)
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Take a record back to "needs review"' })
  unverify(@CurrentAuth() auth: AuthContext, @Param('kind', kindPipe) kind: EntityKind, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UnverifyDto, @Meta() meta: RequestMeta) {
    return this.admin.unverify(kind, id, dto.note, auth, meta);
  }

  // ------------------------------------------------------------------------------------------------------ imports

  @Get('imports')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'Import history: every file read, by whom, and what it changed' })
  imports(@Query() q: ImportsQueryDto) {
    return this.admin.listImports(q);
  }

  @Get('imports/:id')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'One import: each worksheet and how many of its rows were used, and every issue found' })
  importDetail(@Param('id', ParseUUIDPipe) id: string, @Query() q: IssuesQueryDto) {
    return this.admin.importDetail(id, q);
  }

  @Post('imports')
  @HttpCode(200)
  @RequirePermissions('catalogue.write')
  @ApiConsumes(XLSX)
  @ApiBody({ description: 'The .xlsx workbook itself, as the raw request body (at most 5 MB)', schema: { type: 'string', format: 'binary' } })
  @ApiOperation({ summary: 'Import a brands and models, filter interchange or oil and coolant workbook. ?dryRun=true reports without saving.' })
  upload(@CurrentAuth() auth: AuthContext, @Query() q: ImportUploadQueryDto, @Body() body: unknown, @Headers('x-file-name') name: string | undefined, @Meta() meta: RequestMeta) {
    return this.admin.upload(body, name, q.dryRun ?? false, auth, meta);
  }
}
