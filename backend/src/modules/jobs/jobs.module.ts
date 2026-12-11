import { Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module.js';
import { MoneyModule } from '../money/money.module.js';
import { PeopleModule } from '../people/people.module.js';
import { TractorIntelligenceModule } from '../tractor-intelligence/tractor-intelligence.module.js';
import { FilesModule } from '../files/files.module.js';
import { MessagingModule } from '../messaging/messaging.module.js';
import { BookingPhotosService } from './booking-photos.service.js';
import { EstimatesService } from './estimates.service.js';
import { AdminJobsController, CustomerEstimatesController, CustomerPartsController, CustomerPhotosController, MechanicJobsController } from './jobs.controller.js';
import { JobsService } from './jobs.service.js';

@Module({
  imports: [BookingsModule, FilesModule, MessagingModule, MoneyModule, PeopleModule, TractorIntelligenceModule],
  controllers: [MechanicJobsController, CustomerPartsController, CustomerEstimatesController, CustomerPhotosController, AdminJobsController],
  providers: [JobsService, EstimatesService, BookingPhotosService],
})
export class JobsModule {}
