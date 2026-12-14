import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { BookingStatus, UserRole } from '../../generated/prisma/client.js';
import { CurrentAuth, Meta, RequirePermissions, Roles } from '../auth/auth.decorators.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { NEEDS_MECHANIC } from './booking-state.js';
import { BookingViewService } from './booking-view.service.js';
import { BookingsService } from './bookings.service.js';
import { AssignMechanicDto, BookingListQueryDto, CancelBookingDto, CreateBookingDto, RejectOfferDto, ReviewDto, ReviewStatusDto } from './dto/bookings.dto.js';
import { ReviewsService } from './reviews.service.js';
import { OffersService } from './offers.service.js';

@ApiTags('bookings')
@ApiBearerAuth()
@Roles(UserRole.CUSTOMER)
@Controller('bookings')
export class BookingsController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly views: BookingViewService,
    private readonly reviews: ReviewsService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Book standard services for one of my tractors. The price is fixed at this moment.' })
  create(@CurrentAuth() auth: AuthContext, @Body() dto: CreateBookingDto, @Meta() meta: RequestMeta) {
    return this.bookings.create(auth, dto, meta);
  }

  @Get()
  @ApiOperation({ summary: 'My bookings, newest first' })
  @ApiOkResponse({ description: '{ items: BookingSummary[], nextCursor }' })
  list(@CurrentAuth() auth: AuthContext, @Query() query: BookingListQueryDto) {
    return this.bookings.listForCustomer(auth, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One of my bookings: quote, mechanic, progress, invoice, payment and the completion code' })
  async detail(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.views.detail(id, await this.bookings.customerViewer(auth));
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancel a booking before work has started' })
  cancel(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelBookingDto, @Meta() meta: RequestMeta) {
    return this.bookings.cancel(id, auth, dto.reason, meta);
  }

  @Post(':id/review')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rate the work on my completed booking (once): 1-5 stars, quick tags and an optional comment. 409 REVIEW_EXISTS if already rated.' })
  review(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewDto, @Meta() meta: RequestMeta) {
    return this.reviews.submit(auth, id, dto, meta);
  }
}

@ApiTags('mechanic-offers')
@ApiBearerAuth()
@Roles(UserRole.MECHANIC)
@Controller('mechanic/offers')
export class MechanicOffersController {
  constructor(private readonly offers: OffersService) {}

  @Get()
  @ApiOperation({ summary: 'Job offers waiting for my answer' })
  inbox(@CurrentAuth() auth: AuthContext) {
    return this.offers.inbox(auth);
  }

  @Post(':id/accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Accept a job. The first mechanic to accept gets it; everyone else is told it is gone.' })
  accept(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.offers.accept(auth, id, meta);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @ApiOperation({ summary: 'Decline a job' })
  reject(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RejectOfferDto, @Meta() meta: RequestMeta) {
    return this.offers.reject(auth, id, dto.reason, meta);
  }
}

@ApiTags('admin-bookings')
@ApiBearerAuth()
@Controller('admin/bookings')
export class AdminBookingsController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly views: BookingViewService,
    private readonly offers: OffersService,
    private readonly reviews: ReviewsService,
  ) {}

  @Get()
  @RequirePermissions('bookings.read')
  @ApiOperation({ summary: 'All bookings, newest first; filter by status or search the booking number' })
  list(@Query() query: BookingListQueryDto) {
    return this.views.list(
      {
        ...(query.status ? { status: query.status } : {}),
        ...(query.needsMechanic ? { status: { in: [...NEEDS_MECHANIC] } } : {}),
        ...(query.requestKind ? { requestKind: query.requestKind } : {}),
        ...(query.scope === 'active' ? { status: { notIn: [BookingStatus.COMPLETED, BookingStatus.CANCELLED] } } : {}),
        ...(query.search ? { bookingNo: { contains: query.search, mode: 'insensitive' as const } } : {}),
      },
      { cursor: query.cursor, limit: query.limit ?? 25, viewer: 'admin' },
    );
  }

  @Get(':id')
  @RequirePermissions('bookings.read')
  @ApiOperation({ summary: 'Everything about one booking, including every offer and payment' })
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.views.detail(id, { kind: 'admin' });
  }

  @Get(':id/assignable-mechanics')
  @RequirePermissions('bookings.manage')
  @ApiOperation({ summary: 'Approved mechanics to choose from, with availability, distance to the job, skills, workload and any warnings' })
  assignable(@Param('id', ParseUUIDPipe) id: string) {
    return this.offers.assignable(id);
  }

  @Post(':id/assign')
  @HttpCode(200)
  @RequirePermissions('bookings.manage')
  @ApiOperation({ summary: 'Put a chosen mechanic on this booking, or replace the one it has. The mechanic is notified.' })
  assign(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignMechanicDto, @Meta() meta: RequestMeta) {
    return this.offers.assign(auth, id, dto.mechanicId, meta);
  }

  @Post(':id/redispatch')
  @HttpCode(200)
  @RequirePermissions('bookings.manage')
  @ApiOperation({ summary: 'Offer the job to nearby mechanics again (only while automatic assignment is switched on)' })
  redispatch(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.offers.redispatch(auth, id, meta);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermissions('bookings.manage')
  @ApiOperation({ summary: 'Cancel a booking before work has started' })
  cancel(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelBookingDto, @Meta() meta: RequestMeta) {
    return this.bookings.cancel(id, auth, dto.reason, meta);
  }

  @Post(':id/review/status')
  @HttpCode(200)
  @RequirePermissions('bookings.manage')
  @ApiOperation({ summary: 'Hide the owner\'s rating of this booking (it then stops counting in the mechanic\'s average) or show it again' })
  reviewStatus(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewStatusDto, @Meta() meta: RequestMeta) {
    return this.reviews.setStatus(auth, id, dto.status, meta);
  }
}
