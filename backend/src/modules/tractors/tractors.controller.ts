import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Delete } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Authenticated, CurrentAuth, Meta, RequirePermissions } from '../auth/auth.decorators.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { CreatePartDto, CreateVariantDto, FitmentDto, ImportQueryDto, PartQueryDto, UpdateBrandDto, UpdateModelDto, UpdatePartDto, UpdateVariantDto } from './dto/tractors.dto.js';
import { TractorsService } from './tractors.service.js';

@ApiTags('tractor-catalogue')
@ApiBearerAuth()
@Controller('catalogue/tractor-models')
export class TractorCatalogueController {
  constructor(private readonly tractors: TractorsService) {}

  @Get(':id')
  @Authenticated()
  @ApiOperation({ summary: 'One tractor model with its variants and each variant\'s specification (shown with a verified / not-verified flag)' })
  model(@Param('id', ParseUUIDPipe) id: string) {
    return this.tractors.modelDetail(id);
  }
}

@ApiTags('admin-tractors')
@ApiBearerAuth()
@Controller('admin/tractors')
export class AdminTractorsController {
  constructor(private readonly tractors: TractorsService) {}

  @Get('spec-fields')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'The fields of a specification (label, group, unit, allowed range), for drawing the editor' })
  specFields() {
    return this.tractors.specFields();
  }

  @Get('tree')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'Every brand, model and variant, with whether a specification exists and is verified' })
  tree() {
    return this.tractors.adminTree();
  }

  @Get('variants/:id')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'One variant: its editable specification and the spare parts linked to it' })
  variant(@Param('id', ParseUUIDPipe) id: string) {
    return this.tractors.adminVariant(id);
  }

  @Patch('brands/:id')
  @HttpCode(200)
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Rename a brand or switch it off' })
  brand(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBrandDto, @Meta() meta: RequestMeta) {
    return this.tractors.updateBrand(id, dto, auth, meta);
  }

  @Patch('models/:id')
  @HttpCode(200)
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Edit a model or switch it off' })
  updateModel(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateModelDto, @Meta() meta: RequestMeta) {
    return this.tractors.updateModel(id, dto, auth, meta);
  }

  @Put('models/:id/image')
  @HttpCode(200)
  @RequirePermissions('catalogue.write')
  @ApiConsumes('image/jpeg', 'image/png', 'image/webp')
  @ApiBody({ description: 'The picture itself (JPEG, PNG or WebP, at most 6 MB)', schema: { type: 'string', format: 'binary' } })
  @ApiOperation({ summary: 'Set the catalogue picture of a model. Send the picture as the raw request body.' })
  image(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Headers('x-file-name') name: string | undefined,
    @Meta() meta: RequestMeta,
  ) {
    return this.tractors.setModelImage(id, body, name, auth, meta);
  }

  @Post('models/:id/variants')
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Add a variant to a model' })
  createVariant(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateVariantDto, @Meta() meta: RequestMeta) {
    return this.tractors.createVariant(id, dto, auth, meta);
  }

  @Patch('variants/:id')
  @HttpCode(200)
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Edit a variant or switch it off' })
  updateVariant(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateVariantDto, @Meta() meta: RequestMeta) {
    return this.tractors.updateVariant(id, dto, auth, meta);
  }

  @Put('variants/:id/spec')
  @HttpCode(200)
  @RequirePermissions('catalogue.write')
  @ApiBody({ description: 'Any of the specification fields (engineType, engineHp, gearbox, ...), plus extra rows, source, notes and isVerified. Send null to clear a value.', schema: { type: 'object' } })
  @ApiOperation({ summary: 'Create or edit the specification of a variant. Set isVerified once the numbers are checked against the maker.' })
  spec(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Meta() meta: RequestMeta) {
    return this.tractors.putSpec(id, body, auth, meta);
  }

  @Post('import')
  @HttpCode(200)
  @RequirePermissions('catalogue.write')
  @ApiBody({ description: 'A dataset: { version: 1, source, brands: [{ name, models: [{ name, horsepower, variants: [{ name, spec }] }] }] }', schema: { type: 'object' } })
  @ApiOperation({ summary: 'Load a tractor dataset. Never deletes; never touches a verified specification. Use dryRun=true first.' })
  import(@CurrentAuth() auth: AuthContext, @Query() query: ImportQueryDto, @Body() body: unknown, @Meta() meta: RequestMeta) {
    return this.tractors.importDataset(body, query.mode ?? 'missing', query.dryRun ?? false, auth, meta);
  }

  @Get('parts')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'Spare parts, with how many tractors each is linked to' })
  parts(@Query() query: PartQueryDto) {
    return this.tractors.listParts(query);
  }

  @Post('parts')
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Add a spare part' })
  createPart(@CurrentAuth() auth: AuthContext, @Body() dto: CreatePartDto, @Meta() meta: RequestMeta) {
    return this.tractors.createPart(dto, auth, meta);
  }

  @Patch('parts/:id')
  @HttpCode(200)
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Edit a spare part or switch it off' })
  updatePart(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePartDto, @Meta() meta: RequestMeta) {
    return this.tractors.updatePart(id, dto, auth, meta);
  }

  @Post('fitments')
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Record that a spare part fits a tractor model (all its variants) or one variant' })
  addFitment(@CurrentAuth() auth: AuthContext, @Body() dto: FitmentDto, @Meta() meta: RequestMeta) {
    return this.tractors.addFitment(dto, auth, meta);
  }

  @Delete('fitments/:id')
  @HttpCode(200)
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Remove a part-to-tractor link' })
  removeFitment(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.tractors.removeFitment(id, auth, meta);
  }
}
