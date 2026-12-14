import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CatalogueModule } from '../catalogue/catalogue.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { TractorIntelligenceModule } from '../tractor-intelligence/tractor-intelligence.module.js';
import { TractorsModule } from '../tractors/tractors.module.js';
import { PeopleModule } from '../people/people.module.js';
import { BookingNotifier } from './booking-notifier.service.js';
import { BookingStatusService } from './booking-status.service.js';
import { BookingViewService } from './booking-view.service.js';
import { AdminBookingsController, BookingsController, MechanicOffersController } from './bookings.controller.js';
import { BookingsService } from './bookings.service.js';
import { CompletionCodeService } from './completion-code.service.js';
import { DispatchService } from './dispatch.service.js';
import { DispatchSweeper } from './dispatch.sweeper.js';
import { OffersService } from './offers.service.js';
import { ReviewsService } from './reviews.service.js';

@Module({
  imports: [AuthModule, CatalogueModule, NotificationsModule, PeopleModule, TractorsModule, TractorIntelligenceModule],
  controllers: [BookingsController, MechanicOffersController, AdminBookingsController],
  providers: [BookingNotifier, BookingStatusService, BookingViewService, BookingsService, CompletionCodeService, DispatchService, DispatchSweeper, OffersService, ReviewsService],
  exports: [BookingNotifier, BookingStatusService, BookingViewService, CompletionCodeService, DispatchService, OffersService],
})
export class BookingsModule {}
