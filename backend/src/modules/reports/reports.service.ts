import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { localDate } from '../../common/business-time.js';
import { fmt, ZERO } from '../../common/money.js';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { BookingStatus, MechanicApprovalStatus, PaymentStatus, SettlementStatus } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { NEEDS_MECHANIC } from '../bookings/booking-state.js';
import { BookingViewService } from '../bookings/booking-view.service.js';
import { SettingsService } from '../platform-settings/settings.service.js';

const DAY = 24 * 60 * 60 * 1000;

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly views: BookingViewService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  /** Everything the dashboard's first screen needs, in one round trip. */
  async overview() {
    const now = new Date();
    const offset = await this.settings.getInteger('business.utc_offset_minutes');
    const since30 = new Date(now.getTime() - 30 * DAY);
    const since14 = new Date(now.getTime() - 13 * DAY);
    const today = localDate(now, offset);

    const [byStatus, recentRows, mechanicsApproved, mechanicsAvailable, mechanicsPending, customers, invoiced, invoiced30, commissions, cashWaiting, draftSettlements, paid, owed, recent] = await Promise.all([
      this.prisma.booking.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.booking.findMany({ where: { createdAt: { gte: since14 } }, select: { createdAt: true } }),
      this.prisma.mechanic.count({ where: { deletedAt: null, approvalStatus: MechanicApprovalStatus.APPROVED } }),
      this.prisma.mechanic.count({ where: { deletedAt: null, approvalStatus: MechanicApprovalStatus.APPROVED, isAvailable: true } }),
      this.prisma.mechanic.count({ where: { deletedAt: null, approvalStatus: { in: [MechanicApprovalStatus.PENDING, MechanicApprovalStatus.UNDER_REVIEW] } } }),
      this.prisma.customer.count({ where: { deletedAt: null } }),
      this.prisma.invoice.aggregate({ where: { status: 'ISSUED' }, _sum: { grandTotal: true }, _count: { _all: true } }),
      this.prisma.invoice.aggregate({ where: { status: 'ISSUED', issuedAt: { gte: since30 } }, _sum: { grandTotal: true } }),
      this.prisma.commission.aggregate({ _sum: { commissionAmount: true } }),
      this.prisma.payment.count({ where: { status: PaymentStatus.RECORDED } }),
      this.prisma.settlement.count({ where: { status: SettlementStatus.DRAFT } }),
      this.prisma.payment.groupBy({ by: ['method', 'isSimulated'], where: { status: PaymentStatus.SUCCEEDED }, _sum: { amount: true } }),
      this.prisma.ledgerEntry.aggregate({ _sum: { amount: true } }),
      this.views.list({}, { limit: 6, viewer: 'admin' }),
    ]);

    const counts = Object.fromEntries(Object.values(BookingStatus).map((s) => [s, 0])) as Record<BookingStatus, number>;
    for (const row of byStatus) counts[row.status] = row._count._all;
    const open = Object.entries(counts).filter(([s]) => s !== BookingStatus.COMPLETED && s !== BookingStatus.CANCELLED).reduce((a, [, n]) => a + n, 0);

    const perDay = new Map<string, number>();
    for (let i = 13; i >= 0; i--) perDay.set(localDate(new Date(now.getTime() - i * DAY), offset), 0);
    for (const r of recentRows) {
      const day = localDate(r.createdAt, offset);
      if (perDay.has(day)) perDay.set(day, (perDay.get(day) ?? 0) + 1);
    }
    const sumPaid = (method: 'CASH' | 'ONLINE') => paid.filter((p) => p.method === method).reduce((a, p) => a.plus(p._sum.amount ?? 0), ZERO);

    return {
      generatedAt: now.toISOString(),
      today,
      paymentsMode: this.config.getOrThrow<string>('PAYMENTS_MODE'),
      bookings: {
        total: Object.values(counts).reduce((a, n) => a + n, 0),
        open,
        byStatus: counts,
        perDay: [...perDay].map(([date, count]) => ({ date, count })),
      },
      people: { customers, mechanicsApproved, mechanicsAvailable, mechanicsPending },
      money: {
        invoicedTotal: fmt(invoiced._sum.grandTotal ?? 0),
        invoiceCount: invoiced._count._all,
        invoiced30Days: fmt(invoiced30._sum.grandTotal ?? 0),
        commissionEarned: fmt(commissions._sum.commissionAmount ?? 0),
        collectedCash: fmt(sumPaid('CASH')),
        collectedOnline: fmt(sumPaid('ONLINE')),
        onlineIsSimulated: paid.some((p) => p.method === 'ONLINE' && p.isSimulated),
        mechanicBalanceTotal: fmt(owed._sum.amount ?? 0),
      },
      attention: {
        // New requests plus any still searching or unassigned: everything an admin has to put a mechanic on.
        needsMechanic: NEEDS_MECHANIC.reduce((a, s) => a + counts[s], 0),
        cashAwaitingConfirmation: cashWaiting,
        mechanicsAwaitingApproval: mechanicsPending,
        draftSettlements,
      },
      recentBookings: recent.items,
    };
  }
}

