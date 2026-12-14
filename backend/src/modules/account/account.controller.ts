import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '../../generated/prisma/client.js';
import { CurrentAuth, Meta, RequirePermissions, Roles } from '../auth/auth.decorators.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { AccountService } from './account.service.js';
import { ComplaintsService } from './complaints.service.js';
import {
  AddressInputDto,
  AdminComplaintQueryDto,
  AdminComplaintUpdateDto,
  DeleteAccountDto,
  GeoReverseDto,
  GeoSearchDto,
  PhoneChangeRequestDto,
  PhoneChangeVerifyDto,
  RaiseComplaintDto,
  UpdateAccountDto,
} from './dto/account.dto.js';
import { GeocoderService } from './geocoder.service.js';

@ApiTags('account')
@ApiBearerAuth()
@Roles(UserRole.CUSTOMER, UserRole.MECHANIC)
@Controller('me')
export class AccountController {
  constructor(
    private readonly account: AccountService,
    private readonly complaints: ComplaintsService,
  ) {}

  @Get('account')
  @ApiOperation({ summary: 'My account: name, phone, email, language and photo' })
  get(@CurrentAuth() auth: AuthContext) {
    return this.account.account(auth);
  }

  @Patch('account')
  @ApiOperation({ summary: 'Change my language or email address' })
  update(@CurrentAuth() auth: AuthContext, @Body() dto: UpdateAccountDto, @Meta() meta: RequestMeta) {
    return this.account.updateAccount(auth, dto, meta);
  }

  @Post('account/delete')
  @HttpCode(200)
  @ApiOperation({ summary: 'Close my account (refused while a booking or job is still open)' })
  remove(@CurrentAuth() auth: AuthContext, @Body() dto: DeleteAccountDto, @Meta() meta: RequestMeta) {
    return this.account.deleteAccount(auth, dto, meta);
  }

  @Post('phone/request')
  @HttpCode(200)
  @ApiOperation({ summary: 'Change my mobile number, step 1: send a code to the new number' })
  phoneRequest(@CurrentAuth() auth: AuthContext, @Body() dto: PhoneChangeRequestDto, @Meta() meta: RequestMeta) {
    return this.account.requestPhoneChange(auth, dto, meta);
  }

  @Post('phone/verify')
  @HttpCode(200)
  @ApiOperation({ summary: 'Change my mobile number, step 2: the code from the new number' })
  phoneVerify(@CurrentAuth() auth: AuthContext, @Body() dto: PhoneChangeVerifyDto, @Meta() meta: RequestMeta) {
    return this.account.verifyPhoneChange(auth, dto, meta);
  }

  @Put('photo')
  @HttpCode(200)
  @ApiConsumes('image/jpeg', 'image/png', 'image/webp')
  @ApiBody({ description: 'The picture itself (JPEG, PNG or WebP, at most 6 MB)', schema: { type: 'string', format: 'binary' } })
  @ApiOperation({ summary: 'Set my profile photo. Send the picture as the raw request body.' })
  setPhoto(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Headers('x-file-name') name: string | undefined, @Meta() meta: RequestMeta) {
    return this.account.setPhoto(auth, body, name, meta);
  }

  @Delete('photo')
  @ApiOperation({ summary: 'Remove my profile photo' })
  removePhoto(@CurrentAuth() auth: AuthContext, @Meta() meta: RequestMeta) {
    return this.account.removePhoto(auth, meta);
  }

  @Get('addresses')
  @ApiOperation({ summary: 'My saved places, the selected one first' })
  addresses(@CurrentAuth() auth: AuthContext) {
    return this.account.addresses(auth);
  }

  @Post('addresses')
  @ApiOperation({ summary: 'Save a place (Home, Farm, Work or Other). It becomes the selected place unless select is false.' })
  createAddress(@CurrentAuth() auth: AuthContext, @Body() dto: AddressInputDto, @Meta() meta: RequestMeta) {
    return this.account.createAddress(auth, dto, meta);
  }

  @Put('addresses/:id')
  @ApiOperation({ summary: 'Change a saved place' })
  updateAddress(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AddressInputDto, @Meta() meta: RequestMeta) {
    return this.account.updateAddress(auth, id, dto, meta);
  }

  @Post('addresses/:id/select')
  @HttpCode(200)
  @ApiOperation({ summary: 'Use this place: for a customer, bookings start from it; for a mechanic, it becomes the centre of the working area' })
  selectAddress(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.account.selectAddress(auth, id, meta);
  }

  @Delete('addresses/:id')
  @ApiOperation({ summary: 'Remove a saved place' })
  deleteAddress(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.account.deleteAddress(auth, id, meta);
  }

  @Get('complaints')
  @ApiOperation({ summary: 'Complaints and help requests I raised, newest first' })
  myComplaints(@CurrentAuth() auth: AuthContext) {
    return this.complaints.mine(auth);
  }

  @Post('complaints')
  @ApiOperation({ summary: 'Raise a complaint or ask for help' })
  raise(@CurrentAuth() auth: AuthContext, @Body() dto: RaiseComplaintDto, @Meta() meta: RequestMeta) {
    return this.complaints.raise(auth, dto, meta);
  }
}

@ApiTags('account')
@ApiBearerAuth()
@Roles(UserRole.CUSTOMER, UserRole.MECHANIC)
@Controller('geo')
export class GeoController {
  constructor(private readonly geocoder: GeocoderService) {}

  @Get('search')
  @ApiOperation({ summary: 'Find a village, town, pincode or address in India (for the location picker)' })
  search(@Query() q: GeoSearchDto) {
    return this.geocoder.search(q.q, q.lang);
  }

  @Get('reverse')
  @ApiOperation({ summary: 'The address at a point (the GPS fix, or a pin on the map). null when nothing is known there.' })
  async reverse(@Query() q: GeoReverseDto) {
    return { place: await this.geocoder.reverse(q.lat, q.lng, q.lang) };
  }
}

@ApiTags('admin-support')
@ApiBearerAuth()
@Controller('admin/complaints')
export class AdminComplaintsController {
  constructor(private readonly complaints: ComplaintsService) {}

  @Get()
  @RequirePermissions('support.read')
  @ApiOperation({ summary: 'Complaints and help requests from customers and mechanics, newest first' })
  list(@Query() query: AdminComplaintQueryDto) {
    return this.complaints.list(query);
  }

  @Patch(':id')
  @RequirePermissions('support.manage')
  @ApiOperation({ summary: 'Change the status, write the resolution the person sees, or add team notes' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AdminComplaintUpdateDto, @CurrentAuth() actor: AuthContext, @Meta() meta: RequestMeta) {
    return this.complaints.update(id, dto, actor, meta);
  }
}
