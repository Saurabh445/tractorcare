import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Authenticated, CurrentAuth, Meta, RequirePermissions } from '../auth/auth.decorators.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { CatalogueService } from './catalogue.service.js';
import {
  AdminServiceQueryDto,
  CreateBrandDto,
  CreatePricingDto,
  CreateServiceDto,
  CreateTaxRateDto,
  CreateTimeSlotDto,
  CreateTractorModelDto,
  ServicePriceQueryDto,
  UpdatePricingDto,
  UpdateServiceDto,
  UpdateTimeSlotDto,
} from './dto/catalogue.dto.js';

/** What customers and mechanics read. */
@ApiTags('catalogue')
@ApiBearerAuth()
@Controller('catalogue')
export class CatalogueController {
  constructor(
    private readonly catalogue: CatalogueService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('categories')
  @Authenticated()
  @ApiOperation({ summary: 'Service categories' })
  @ApiOkResponse({ description: '[{ id, name, description, isActive }]' })
  categories() {
    return this.catalogue.categories();
  }

  @Get('services')
  @Authenticated()
  @ApiOperation({ summary: 'Bookable services. Pass tractorId (customers) to see the price for that tractor.' })
  @ApiOkResponse({ description: 'ServiceView[]: id, name, category, price (null when none applies), applicable' })
  async services(@Query() query: ServicePriceQueryDto, @CurrentAuth() auth: AuthContext) {
    let customerId: string | null = null;
    if (query.tractorId && auth.role === UserRole.CUSTOMER) {
      customerId = (await this.prisma.customer.findUnique({ where: { userId: auth.userId }, select: { id: true } }))?.id ?? null;
    }
    return this.catalogue.services(customerId, query.tractorId);
  }

  @Get('tractor-brands')
  @Authenticated()
  @ApiOperation({ summary: 'Tractor brands with their models' })
  @ApiOkResponse({ description: '[{ id, name, models: [{ id, name, horsepower, category, imageUrl }] }]' })
  brands() {
    return this.catalogue.brandsWithModels();
  }

  @Get('time-slots')
  @Authenticated()
  @ApiOperation({ summary: 'Booking time slots' })
  @ApiOkResponse({ description: '[{ id, label, start, end }] (24-hour HH:MM)' })
  slots() {
    return this.catalogue.timeSlots();
  }
}

/** What admins with catalogue permissions manage. */
@ApiTags('admin-catalogue')
@ApiBearerAuth()
@Controller('admin/catalogue')
export class AdminCatalogueController {
  constructor(private readonly catalogue: CatalogueService) {}

  @Get('categories')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'All categories, including switched-off ones' })
  categories() {
    return this.catalogue.categories(true);
  }

  @Get('services')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'All services with every price row' })
  services(@Query() query: AdminServiceQueryDto) {
    return this.catalogue.adminServices(query.includeInactive ?? false);
  }

  @Post('services')
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Create a service' })
  createService(@Body() dto: CreateServiceDto, @CurrentAuth() actor: AuthContext, @Meta() meta: RequestMeta) {
    return this.catalogue.createService(dto, actor, meta);
  }

  @Patch('services/:id')
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Edit or switch off a service' })
  updateService(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateServiceDto, @CurrentAuth() actor: AuthContext, @Meta() meta: RequestMeta) {
    return this.catalogue.updateService(id, dto, actor, meta);
  }

  @Post('services/:id/pricing')
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Add a price: general, for a horsepower range, or for one tractor model' })
  createPricing(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreatePricingDto, @CurrentAuth() actor: AuthContext, @Meta() meta: RequestMeta) {
    return this.catalogue.createPricing(id, dto, actor, meta);
  }

  @Patch('pricing/:id')
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Change or switch off a price (past bookings keep the price they were quoted)' })
  updatePricing(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePricingDto, @CurrentAuth() actor: AuthContext, @Meta() meta: RequestMeta) {
    return this.catalogue.updatePricing(id, dto, actor, meta);
  }

  @Get('tax-rates')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'Tax rates' })
  taxRates() {
    return this.catalogue.taxRates();
  }

  @Post('tax-rates')
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Create a tax rate' })
  createTaxRate(@Body() dto: CreateTaxRateDto, @CurrentAuth() actor: AuthContext, @Meta() meta: RequestMeta) {
    return this.catalogue.createTaxRate(dto, actor, meta);
  }

  @Post('tractor-brands')
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Add a tractor brand' })
  createBrand(@Body() dto: CreateBrandDto, @CurrentAuth() actor: AuthContext, @Meta() meta: RequestMeta) {
    return this.catalogue.createBrand(dto, actor, meta);
  }

  @Post('tractor-models')
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Add a tractor model' })
  createModel(@Body() dto: CreateTractorModelDto, @CurrentAuth() actor: AuthContext, @Meta() meta: RequestMeta) {
    return this.catalogue.createTractorModel(dto, actor, meta);
  }

  @Get('time-slots')
  @RequirePermissions('catalogue.read')
  @ApiOperation({ summary: 'All time slots, including switched-off ones' })
  slots() {
    return this.catalogue.timeSlots(true);
  }

  @Post('time-slots')
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Add a time slot' })
  createSlot(@Body() dto: CreateTimeSlotDto, @CurrentAuth() actor: AuthContext, @Meta() meta: RequestMeta) {
    return this.catalogue.createTimeSlot(dto, actor, meta);
  }

  @Patch('time-slots/:id')
  @RequirePermissions('catalogue.write')
  @ApiOperation({ summary: 'Edit or switch off a time slot' })
  updateSlot(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTimeSlotDto, @CurrentAuth() actor: AuthContext, @Meta() meta: RequestMeta) {
    return this.catalogue.updateTimeSlot(id, dto, actor, meta);
  }
}
