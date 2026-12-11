import { Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module.js';
import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';

@Module({ imports: [BookingsModule], controllers: [ReportsController], providers: [ReportsService] })
export class ReportsModule {}
