import { randomUUID } from 'node:crypto';
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentsMode, type EnvironmentVariables } from '../../config/env.validation.js';
import { fmt } from '../../common/money.js';
import { decodeCursor, olderThan, toPage } from '../../common/pagination/cursor.js';
import { BookingStatus, LedgerEntryType, PaymentMethod, PaymentProvider, PaymentStatus, type Payment, type Prisma } from '../../generated/prisma/client.js';
import { PrismaService, type DbClient } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { BookingNotifier } from '../bookings/booking-notifier.service.js';
import { BookingStatusService } from '../bookings/booking-status.service.js';
import { BookingViewService } from '../bookings/booking-view.service.js';
import { ProfilesService } from '../people/profiles.service.js';

const LIVE: PaymentStatus[] = [PaymentStatus.INITIATED, PaymentStatus.PENDING, PaymentStatus.RECORDED, PaymentStatus.SUCCEEDED];

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly profiles: ProfilesService,
    private readonly statuses: BookingStatusService,
    private readonly views: BookingViewService,
    private readonly notifier: BookingNotifier,
  ) {}

  /**
   * Locks the booking and finds what is payable: a completed booking with an issued invoice and no live payment.
   * Holding the booking lock until commit is what stops two taps (or a customer and a mechanic) paying twice.
   */
  private async payable(tx: DbClient, bookingId: string) {
    const booking = await this.statuses.lock(tx, bookingId);
    if (booking.status !== BookingStatus.COMPLETED) {
      throw new ConflictException({ code: 'BOOKING_NOT_COMPLETED', message: 'Payment opens once the job is completed and invoiced.' });
    }
    const invoice = await tx.invoice.findFirst({ where: { bookingId, status: 'ISSUED' } });
    if (!invoice) throw new ConflictException({ code: 'NO_INVOICE', message: 'This booking has no invoice yet.' });
    const live = await tx.payment.findFirst({ where: { invoiceId: invoice.id, status: { in: LIVE } } });
    if (live) {
      throw new ConflictException({
        code: 'ALREADY_PAID',
        message: live.status === PaymentStatus.SUCCEEDED ? 'This invoice is already paid.' : 'A payment for this invoice is already recorded and waiting for confirmation.',
      });
    }
    return { booking, invoice };
  }

  /** Online payment in simulation mode: marks the invoice paid and writes the ledger. No money moves. */
  async simulate(auth: AuthContext, bookingId: string, meta: RequestMeta) {
    if (this.config.getOrThrow<PaymentsMode>('PAYMENTS_MODE') !== PaymentsMode.Simulated) {
      throw new ForbiddenException({ code: 'ONLINE_PAYMENTS_DISABLED', message: 'Online payment is not available. Please pay the mechanic in cash.' });
    }
    const customer = await this.profiles.customerOf(auth.userId);
    await this.views.detail(bookingId, { kind: 'customer', customerId: customer.id }); // 404 unless it is theirs

    await this.prisma.$transaction(async (tx) => {
      const { invoice } = await this.payable(tx, bookingId);
      const now = new Date();
      const payment = await tx.payment.create({
        data: {
          invoiceId: invoice.id,
          bookingId,
          method: PaymentMethod.ONLINE,
          provider: PaymentProvider.SIMULATED,
          isSimulated: true,
          status: PaymentStatus.SUCCEEDED,
          amount: invoice.grandTotal,
          providerReference: `SIM-${randomUUID()}`,
          paidAt: now,
        },
      });
      await this.writeLedger(tx, payment, now);
      await this.notifier.paymentReceived(tx, bookingId, fmt(payment.amount), 'ONLINE');
      await this.audit.record(tx, { actor: auth, meta, action: 'payment.simulate', entityType: 'payment', entityId: payment.id, after: { bookingId, amount: fmt(payment.amount), simulated: true } });
    });
    return this.views.detail(bookingId, { kind: 'customer', customerId: customer.id });
  }

  /** The mechanic reports collecting cash. It counts only once an admin confirms it. */
  async recordCash(auth: AuthContext, bookingId: string, meta: RequestMeta) {
    const mechanic = await this.profiles.mechanicOf(auth.userId);
    await this.views.detail(bookingId, { kind: 'mechanic', mechanicId: mechanic.id }); // 404 unless involved
    await this.prisma.$transaction(async (tx) => {
      const { booking, invoice } = await this.payable(tx, bookingId);
      if (booking.currentMechanicId !== mechanic.id) throw new ForbiddenException({ code: 'NOT_YOUR_JOB', message: 'Only the mechanic who did the job can record its cash payment.' });
      const payment = await tx.payment.create({
        data: { invoiceId: invoice.id, bookingId, method: PaymentMethod.CASH, provider: PaymentProvider.CASH, status: PaymentStatus.RECORDED, amount: invoice.grandTotal, recordedById: auth.userId },
      });
      await this.notifier.cashRecorded(tx, bookingId, fmt(payment.amount));
      await this.audit.record(tx, { actor: auth, meta, action: 'payment.record_cash', entityType: 'payment', entityId: payment.id, after: { bookingId, amount: fmt(payment.amount) } });
    });
    return this.views.detail(bookingId, { kind: 'mechanic', mechanicId: mechanic.id });
  }

  async confirmCash(auth: AuthContext, paymentId: string, meta: RequestMeta) {
    await this.prisma.$transaction(async (tx) => {
      const payment = await this.lockPayment(tx, paymentId);
      if (payment.status !== PaymentStatus.RECORDED) {
        throw new ConflictException({ code: 'PAYMENT_NOT_AWAITING_CONFIRMATION', message: 'Only a recorded cash payment can be confirmed.' });
      }
      const now = new Date();
      const confirmed = await tx.payment.update({ where: { id: paymentId }, data: { status: PaymentStatus.SUCCEEDED, confirmedById: auth.userId, paidAt: now } });
      await this.writeLedger(tx, confirmed, now);
      await this.notifier.paymentReceived(tx, payment.bookingId, fmt(confirmed.amount), 'CASH', auth.userId); // the admin who confirmed it is not told what they just did
      await this.audit.record(tx, { actor: auth, meta, action: 'payment.confirm_cash', entityType: 'payment', entityId: paymentId, before: { status: payment.status }, after: { status: 'SUCCEEDED' } });
    });
    return this.paymentView(paymentId);
  }

  async rejectCash(auth: AuthContext, paymentId: string, reason: string, meta: RequestMeta) {
    await this.prisma.$transaction(async (tx) => {
      const payment = await this.lockPayment(tx, paymentId);
      if (payment.status !== PaymentStatus.RECORDED) {
        throw new ConflictException({ code: 'PAYMENT_NOT_AWAITING_CONFIRMATION', message: 'Only a recorded cash payment can be rejected.' });
      }
      await tx.payment.update({ where: { id: paymentId }, data: { status: PaymentStatus.FAILED, failureReason: reason, confirmedById: auth.userId } });
      await this.notifier.cashRejected(tx, payment.bookingId, fmt(payment.amount), reason);
      await this.audit.record(tx, { actor: auth, meta, action: 'payment.reject_cash', entityType: 'payment', entityId: paymentId, before: { status: payment.status }, after: { status: 'FAILED', reason } });
    });
    return this.paymentView(paymentId);
  }

  private async lockPayment(tx: DbClient, id: string): Promise<Payment> {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM payments WHERE id = ${id}::uuid FOR UPDATE`;
    if (rows.length === 0) throw new NotFoundException({ code: 'PAYMENT_NOT_FOUND', message: 'That payment was not found.' });
    return tx.payment.findUniqueOrThrow({ where: { id } });
  }

  /**
   * A successful payment moves the mechanic's running balance. Sign convention: positive = the platform owes the
   * mechanic, negative = the mechanic owes the platform.
   *  - online: the platform holds the customer's money and owes the mechanic their payable;
   *  - cash:   the mechanic holds the money and owes the platform its commission.
   */
  private async writeLedger(tx: DbClient, payment: Payment, at: Date): Promise<void> {
    const commission = await tx.commission.findUnique({ where: { bookingId: payment.bookingId } });
    if (!commission) return;
    const online = payment.method === PaymentMethod.ONLINE;
    const amount = online ? commission.mechanicPayable : commission.commissionAmount.neg();
    if (amount.isZero()) return; // the ledger rejects zero-value payable/receivable rows, and there is nothing to record
    await tx.ledgerEntry.create({
      data: {
        mechanicId: commission.mechanicId,
        entryType: online ? LedgerEntryType.ONLINE_PAYABLE : LedgerEntryType.CASH_RECEIVABLE,
        amount,
        bookingId: payment.bookingId,
        paymentId: payment.id,
        commissionId: commission.id,
        occurredAt: at,
        memo: online ? 'Online payment (simulated): amount owed to the mechanic' : 'Cash collected by the mechanic: commission owed to the platform',
      },
    });
  }

  private async paymentView(id: string) {
    const rows = await this.list({ id });
    return rows.items[0];
  }

  async list(query: { id?: string; status?: PaymentStatus; cursor?: string; limit?: number }) {
    const limit = query.limit ?? 25;
    const where: Prisma.PaymentWhereInput = {
      ...(query.id ? { id: query.id } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.cursor ? olderThan(decodeCursor(query.cursor)) : {}),
    };
    const rows = await this.prisma.payment.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: { invoice: { select: { invoiceNo: true } }, booking: { select: { bookingNo: true, customer: { select: { fullName: true } }, currentMechanic: { select: { fullName: true } } } } },
    });
    const page = toPage(rows, limit);
    return {
      items: page.items.map((p) => ({
        id: p.id,
        bookingId: p.bookingId,
        bookingNo: p.booking.bookingNo,
        invoiceNo: p.invoice.invoiceNo,
        customerName: p.booking.customer.fullName,
        mechanicName: p.booking.currentMechanic?.fullName ?? null,
        method: p.method,
        provider: p.provider,
        status: p.status,
        isSimulated: p.isSimulated,
        amount: fmt(p.amount),
        paidAt: p.paidAt?.toISOString() ?? null,
        failureReason: p.failureReason,
        createdAt: p.createdAt.toISOString(),
      })),
      nextCursor: page.nextCursor,
    };
  }
}
