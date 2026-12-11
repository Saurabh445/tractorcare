import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '../../generated/prisma/client.js';
import { CurrentAuth, Meta, RequirePermissions, Roles } from '../auth/auth.decorators.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { CreateSettlementDto, InvoiceListQueryDto, LedgerQueryDto, PaymentListQueryDto, PayoutDto, RejectPaymentDto, SettlementListQueryDto } from './dto/money.dto.js';
import { InvoiceQueryService } from './invoice-query.service.js';
import { PaymentsService } from './payments.service.js';
import { SettlementsService } from './settlements.service.js';

@ApiTags('payments')
@ApiBearerAuth()
@Controller()
export class PaymentActionsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('bookings/:id/pay/simulate')
  @HttpCode(200)
  @Roles(UserRole.CUSTOMER)
  @ApiOperation({ summary: 'SIMULATED online payment of my completed booking. No real money moves. Only when PAYMENTS_MODE=simulated.' })
  simulate(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.payments.simulate(auth, id, meta);
  }

  @Post('mechanic/jobs/:id/cash-payment')
  @HttpCode(200)
  @Roles(UserRole.MECHANIC)
  @ApiOperation({ summary: 'Record that I collected the invoice amount in cash. It counts once an admin confirms it.' })
  recordCash(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.payments.recordCash(auth, id, meta);
  }
}

@ApiTags('mechanic-earnings')
@ApiBearerAuth()
@Roles(UserRole.MECHANIC)
@Controller('mechanic')
export class MechanicEarningsController {
  constructor(private readonly settlements: SettlementsService) {}

  @Get('earnings')
  @ApiOperation({ summary: 'My balance, recent ledger entries and settlements' })
  earnings(@CurrentAuth() auth: AuthContext) {
    return this.settlements.earningsFor(auth);
  }
}

@ApiTags('admin-money')
@ApiBearerAuth()
@Controller('admin')
export class AdminMoneyController {
  constructor(
    private readonly invoices: InvoiceQueryService,
    private readonly payments: PaymentsService,
    private readonly settlements: SettlementsService,
  ) {}

  @Get('invoices')
  @RequirePermissions('invoices.read')
  @ApiOperation({ summary: 'Invoices, newest first' })
  invoiceList(@Query() query: InvoiceListQueryDto) {
    return this.invoices.list(query);
  }

  @Get('invoices/:id')
  @RequirePermissions('invoices.read')
  @ApiOperation({ summary: 'One invoice as issued, with its payments' })
  invoice(@Param('id', ParseUUIDPipe) id: string) {
    return this.invoices.get(id);
  }

  @Get('payments')
  @RequirePermissions('payments.read')
  @ApiOperation({ summary: 'Payments, newest first. Simulated ones are flagged isSimulated.' })
  paymentList(@Query() query: PaymentListQueryDto) {
    return this.payments.list(query);
  }

  @Post('payments/:id/confirm')
  @HttpCode(200)
  @RequirePermissions('payments.manage')
  @ApiOperation({ summary: 'Confirm that a mechanic really handed over cash' })
  confirm(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.payments.confirmCash(auth, id, meta);
  }

  @Post('payments/:id/reject')
  @HttpCode(200)
  @RequirePermissions('payments.manage')
  @ApiOperation({ summary: 'Reject a recorded cash payment that did not happen' })
  reject(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RejectPaymentDto, @Meta() meta: RequestMeta) {
    return this.payments.rejectCash(auth, id, dto.reason, meta);
  }

  @Get('ledger/balances')
  @RequirePermissions('payments.read')
  @ApiOperation({ summary: 'Per mechanic: what is owed overall and what is not yet settled' })
  balances() {
    return this.settlements.balances();
  }

  @Get('ledger')
  @RequirePermissions('payments.read')
  @ApiOperation({ summary: 'Ledger entries (append-only), newest first' })
  ledger(@Query() query: LedgerQueryDto) {
    return this.settlements.ledger(query);
  }

  @Get('settlements')
  @RequirePermissions('settlements.read')
  @ApiOperation({ summary: 'Settlements, newest first' })
  settlementList(@Query() query: SettlementListQueryDto) {
    return this.settlements.list(query);
  }

  @Get('settlements/:id')
  @RequirePermissions('settlements.read')
  @ApiOperation({ summary: 'One settlement with its ledger entries' })
  settlement(@Param('id', ParseUUIDPipe) id: string) {
    return this.settlements.get(id);
  }

  @Post('settlements')
  @RequirePermissions('settlements.run')
  @ApiOperation({ summary: 'Draft a settlement for a mechanic from everything not yet settled' })
  createSettlement(@CurrentAuth() auth: AuthContext, @Body() dto: CreateSettlementDto, @Meta() meta: RequestMeta) {
    return this.settlements.create(auth, dto.mechanicId, meta);
  }

  @Post('settlements/:id/approve')
  @HttpCode(200)
  @RequirePermissions('settlements.run')
  @ApiOperation({ summary: 'Approve a draft: locks in its ledger entries' })
  approve(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Meta() meta: RequestMeta) {
    return this.settlements.approve(auth, id, meta);
  }

  @Post('settlements/:id/pay')
  @HttpCode(200)
  @RequirePermissions('settlements.run')
  @ApiOperation({ summary: 'Mark an approved settlement paid, with the payout reference' })
  pay(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PayoutDto, @Meta() meta: RequestMeta) {
    return this.settlements.markPaid(auth, id, dto.payoutReference, meta);
  }
}
