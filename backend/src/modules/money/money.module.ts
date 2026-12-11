import { Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module.js';
import { PeopleModule } from '../people/people.module.js';
import { CommissionService } from './commission.service.js';
import { InvoiceQueryService } from './invoice-query.service.js';
import { InvoiceService } from './invoice.service.js';
import { AdminMoneyController, MechanicEarningsController, PaymentActionsController } from './money.controller.js';
import { PaymentsService } from './payments.service.js';
import { SettlementsService } from './settlements.service.js';

@Module({
  imports: [BookingsModule, PeopleModule],
  controllers: [PaymentActionsController, MechanicEarningsController, AdminMoneyController],
  providers: [CommissionService, InvoiceQueryService, InvoiceService, PaymentsService, SettlementsService],
  exports: [CommissionService, InvoiceService],
})
export class MoneyModule {}
