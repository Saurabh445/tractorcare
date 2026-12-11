import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole, UserStatus } from '../../generated/prisma/client.js';
import { CurrentAuth, Meta, RequirePermissions, Roles } from '../auth/auth.decorators.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { AdminPeopleService } from './admin-people.service.js';
import {
  AdminPeopleQueryDto,
  ReasonDto,
  SetAvailabilityDto,
  SetServiceAreaDto,
  SetSkillsDto,
  TractorInputDto,
  UpdateCustomerProfileDto,
  UpdateMechanicProfileDto,
} from './dto/people.dto.js';
import { ProfilesService } from './profiles.service.js';

@ApiTags('customer')
@ApiBearerAuth()
@Roles(UserRole.CUSTOMER)
@Controller('customer')
export class CustomerController {
  constructor(private readonly profiles: ProfilesService) {}

  @Get('profile')
  @ApiOperation({ summary: 'My customer profile' })
  profile(@CurrentAuth() auth: AuthContext) {
    return this.profiles.customerProfile(auth);
  }

  @Patch('profile')
  @ApiOperation({ summary: 'Update my profile' })
  updateProfile(@CurrentAuth() auth: AuthContext, @Body() dto: UpdateCustomerProfileDto, @Meta() meta: RequestMeta) {
    return this.profiles.updateCustomerProfile(auth, dto, meta);
  }

  @Get('tractors')
  @ApiOperation({ summary: 'My tractors' })
  @ApiOkResponse({ description: 'TractorView[]' })
  tractors(@CurrentAuth() auth: AuthContext) {
    return this.profiles.listTractors(auth);
  }

  @Post('tractors')
  @ApiOperation({ summary: 'Add a tractor' })
  createTractor(@CurrentAuth() auth: AuthContext, @Body() dto: TractorInputDto, @Meta() meta: RequestMeta) {
    return this.profiles.createTractor(auth, dto, meta);
  }

  @Get('tractors/:id')
  @ApiOperation({ summary: 'One of my tractors' })
  tractor(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.profiles.getTractor(auth, id);
  }

  @Patch('tractors/:id')
  @ApiOperation({ summary: 'Edit one of my tractors' })
  updateTractor(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TractorInputDto, @Meta() meta: RequestMeta) {
    return this.profiles.updateTractor(auth, id, dto, meta);
  }

  @Put('tractors/:id/photo')
  @HttpCode(200)
  @ApiConsumes('image/jpeg', 'image/png', 'image/webp')
  @ApiBody({ description: 'The picture itself (JPEG, PNG or WebP, at most 6 MB)', schema: { type: 'string', format: 'binary' } })
  @ApiOperation({ summary: 'Set the photo of one of my tractors. Send the picture as the raw request body.' })
  tractorPhoto(
    @CurrentAuth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Headers('x-file-name') name: string | undefined,
    @Meta() meta: RequestMeta,
  ) {
    return this.profiles.setTractorPhoto(auth, id, body, name, meta);
  }

  @Delete('tractors/:id')
  @ApiOperation({ summary: 'Remove a tractor (refused while it has a booking in progress)' })
  deleteTractor(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.profiles.deleteTractor(auth, id, meta);
  }
}

@ApiTags('mechanic')
@ApiBearerAuth()
@Roles(UserRole.MECHANIC)
@Controller('mechanic')
export class MechanicProfileController {
  constructor(private readonly profiles: ProfilesService) {}

  @Get('profile')
  @ApiOperation({ summary: 'My mechanic profile, approval status, skills and service area' })
  profile(@CurrentAuth() auth: AuthContext) {
    return this.profiles.mechanicProfile(auth);
  }

  @Patch('profile')
  @ApiOperation({ summary: 'Update my profile' })
  update(@CurrentAuth() auth: AuthContext, @Body() dto: UpdateMechanicProfileDto, @Meta() meta: RequestMeta) {
    return this.profiles.updateMechanicProfile(auth, dto, meta);
  }

  @Put('skills')
  @ApiOperation({ summary: 'Set the service categories I work on (replaces the previous list)' })
  skills(@CurrentAuth() auth: AuthContext, @Body() dto: SetSkillsDto, @Meta() meta: RequestMeta) {
    return this.profiles.setSkills(auth, dto, meta);
  }

  @Put('service-area')
  @ApiOperation({ summary: 'Set where I work: a centre point and how far I will travel' })
  area(@CurrentAuth() auth: AuthContext, @Body() dto: SetServiceAreaDto, @Meta() meta: RequestMeta) {
    return this.profiles.setServiceArea(auth, dto, meta);
  }

  @Put('availability')
  @ApiOperation({ summary: 'Go on or off duty. Only approved mechanics with skills and an area can go on duty.' })
  availability(@CurrentAuth() auth: AuthContext, @Body() dto: SetAvailabilityDto, @Meta() meta: RequestMeta) {
    return this.profiles.setAvailability(auth, dto, meta);
  }
}

@ApiTags('admin-people')
@ApiBearerAuth()
@Controller('admin')
export class AdminPeopleController {
  constructor(private readonly people: AdminPeopleService) {}

  @Get('customers')
  @RequirePermissions('customers.read')
  @ApiOperation({ summary: 'Customers, newest first, searchable by name or phone' })
  customers(@Query() query: AdminPeopleQueryDto) {
    return this.people.customers(query);
  }

  @Get('customers/:id')
  @RequirePermissions('customers.read')
  @ApiOperation({ summary: 'One customer with tractors and recent bookings' })
  customer(@Param('id', ParseUUIDPipe) id: string) {
    return this.people.customer(id);
  }

  @Post('customers/:id/suspend')
  @HttpCode(200)
  @RequirePermissions('customers.manage')
  @ApiOperation({ summary: 'Suspend a customer: they are signed out and cannot sign in' })
  suspendCustomer(@Param('id', ParseUUIDPipe) id: string, @CurrentAuth() actor: AuthContext, @Meta() meta: RequestMeta) {
    return this.people.setCustomerStatus(id, UserStatus.SUSPENDED, actor, meta);
  }

  @Post('customers/:id/reactivate')
  @HttpCode(200)
  @RequirePermissions('customers.manage')
  @ApiOperation({ summary: 'Reactivate a suspended customer' })
  reactivateCustomer(@Param('id', ParseUUIDPipe) id: string, @CurrentAuth() actor: AuthContext, @Meta() meta: RequestMeta) {
    return this.people.setCustomerStatus(id, UserStatus.ACTIVE, actor, meta);
  }

  @Get('mechanics')
  @RequirePermissions('mechanics.read')
  @ApiOperation({ summary: 'Mechanics, newest first; filter by approval status or search by name or phone' })
  mechanics(@Query() query: AdminPeopleQueryDto) {
    return this.people.mechanics(query);
  }

  @Get('mechanics/:id')
  @RequirePermissions('mechanics.read')
  @ApiOperation({ summary: 'One mechanic with skills, areas and documents' })
  mechanic(@Param('id', ParseUUIDPipe) id: string) {
    return this.people.mechanic(id);
  }

  @Post('mechanics/:id/approve')
  @HttpCode(200)
  @RequirePermissions('mechanics.approve')
  @ApiOperation({ summary: 'Approve a pending mechanic' })
  approve(@Param('id', ParseUUIDPipe) id: string, @CurrentAuth() actor: AuthContext, @Meta() meta: RequestMeta) {
    return this.people.decide(id, 'approve', undefined, actor, meta);
  }

  @Post('mechanics/:id/reject')
  @HttpCode(200)
  @RequirePermissions('mechanics.approve')
  @ApiOperation({ summary: 'Reject a pending mechanic (a reason is required)' })
  reject(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @CurrentAuth() actor: AuthContext, @Meta() meta: RequestMeta) {
    return this.people.decide(id, 'reject', dto.reason, actor, meta);
  }

  @Post('mechanics/:id/suspend')
  @HttpCode(200)
  @RequirePermissions('mechanics.approve')
  @ApiOperation({ summary: 'Suspend an approved mechanic (a reason is required)' })
  suspend(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @CurrentAuth() actor: AuthContext, @Meta() meta: RequestMeta) {
    return this.people.decide(id, 'suspend', dto.reason, actor, meta);
  }

  @Post('mechanics/:id/reinstate')
  @HttpCode(200)
  @RequirePermissions('mechanics.approve')
  @ApiOperation({ summary: 'Reinstate a suspended mechanic' })
  reinstate(@Param('id', ParseUUIDPipe) id: string, @CurrentAuth() actor: AuthContext, @Meta() meta: RequestMeta) {
    return this.people.decide(id, 'reinstate', undefined, actor, meta);
  }
}
