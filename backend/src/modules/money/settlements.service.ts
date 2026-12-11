import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { fmt, ZERO, type Money } from '../../common/money.js';
import { decodeCursor, olderThan, toPage } from '../../common/pagination/cursor.js';
import { LedgerEntryType, SettlementStatus, type LedgerEntry, type Prisma } from '../../generated/prisma/client.js';
import { PrismaService, type DbClient } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { ProfilesService } from '../people/profiles.service.js';

export interface SettlementTotals {
  payable: Money;
  receivable: Money;
  net: Money;
}

/** payable = what the platform owes (sum of positive rows); receivable = what the mechanic owes (sum of negatives, as a positive). */
export function totalsOfEntries(entries: readonly Pick<LedgerEntry, 'amount'>[]): SettlementTotals {
  const payable = entries.filter((e) => e.amount.gt(0)).reduce((a, e) => a.plus(e.amount), ZERO);
  const receivable = entries.filter((e) => e.amount.lt(0)).reduce((a, e) => a.plus(e.amount.neg()), ZERO);
  return { payable, receivable, net: payable.minus(receivable) };
}

const view = (s: Prisma.SettlementGetPayload<{ include: { mechanic: { select: { fullName: true } } } }>) => ({
  id: s.id,
  mechanicId: s.mechanicId,
  mechanicName: s.mechanic.fullName,
  periodStart: s.periodStart.toISOString(),
  periodEnd: s.periodEnd.toISOString(),
  payableTotal: fmt(s.payableTotal),
  receivableTotal: fmt(s.receivableTotal),
  netAmount: fmt(s.netAmount),
  /** Positive: pay the mechanic. Negative: the mechanic owes the platform. */
  direction: s.netAmount.gt(0) ? 'PAY_MECHANIC' : s.netAmount.lt(0) ? 'MECHANIC_PAYS_PLATFORM' : 'NOTHING_DUE',
  status: s.status,
  approvedAt: s.approvedAt?.toISOString() ?? null,
  paidAt: s.paidAt?.toISOString() ?? null,
  payoutReference: s.payoutReference,
  createdAt: s.createdAt.toISOString(),
});

@Injectable()
export class SettlementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly profiles: ProfilesService,
  ) {}

  /** Every mechanic who has any ledger activity: what is outstanding overall, and what no settlement has covered yet. */
  async balances() {
    const rows = await this.prisma.ledgerEntry.groupBy({ by: ['mechanicId'], _sum: { amount: true }, _count: { _all: true } });
    const unsettled = await this.prisma.ledgerEntry.groupBy({ by: ['mechanicId'], where: { settlementId: null }, _sum: { amount: true }, _count: { _all: true } });
    const unsettledBy = new Map(unsettled.map((u) => [u.mechanicId, u]));
    const mechanics = await this.prisma.mechanic.findMany({ where: { id: { in: rows.map((r) => r.mechanicId) } }, select: { id: true, fullName: true } });
    const names = new Map(mechanics.map((m) => [m.id, m.fullName]));
    return rows
      .map((r) => ({
        mechanicId: r.mechanicId,
        mechanicName: names.get(r.mechanicId) ?? 'Unknown',
        balance: fmt(r._sum.amount ?? 0),
        unsettledBalance: fmt(unsettledBy.get(r.mechanicId)?._sum.amount ?? 0),
        unsettledEntries: unsettledBy.get(r.mechanicId)?._count._all ?? 0,
        entries: r._count._all,
      }))
      .sort((a, b) => a.mechanicName.localeCompare(b.mechanicName));
  }

  async ledger(query: { mechanicId?: string; cursor?: string; limit?: number }) {
    const limit = query.limit ?? 50;
    const rows = await this.prisma.ledgerEntry.findMany({
      where: { ...(query.mechanicId ? { mechanicId: query.mechanicId } : {}), ...(query.cursor ? olderThan(decodeCursor(query.cursor)) : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: { mechanic: { select: { fullName: true } }, booking: { select: { bookingNo: true } }, payment: { select: { isSimulated: true } } },
    });
    const page = toPage(rows, limit);
    return {
      items: page.items.map((e) => ({
        id: e.id,
        mechanicId: e.mechanicId,
        mechanicName: e.mechanic.fullName,
        entryType: e.entryType,
        amount: fmt(e.amount),
        bookingNo: e.booking?.bookingNo ?? null,
        settlementId: e.settlementId,
        isSimulated: e.payment?.isSimulated ?? false,
        memo: e.memo,
        occurredAt: e.occurredAt.toISOString(),
      })),
      nextCursor: page.nextCursor,
    };
  }

  /** The signed-in mechanic's own money: balance, recent entries and settlements. */
  async earningsFor(auth: AuthContext) {
    const mechanic = await this.profiles.mechanicOf(auth.userId);
    const [total, unsettled, entries, settlements, commissions] = await Promise.all([
      this.prisma.ledgerEntry.aggregate({ where: { mechanicId: mechanic.id }, _sum: { amount: true } }),
      this.prisma.ledgerEntry.aggregate({ where: { mechanicId: mechanic.id, settlementId: null }, _sum: { amount: true } }),
      this.prisma.ledgerEntry.findMany({ where: { mechanicId: mechanic.id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 30, include: { booking: { select: { bookingNo: true } } } }),
      this.prisma.settlement.findMany({ where: { mechanicId: mechanic.id }, orderBy: { createdAt: 'desc' }, take: 10, include: { mechanic: { select: { fullName: true } } } }),
      this.prisma.commission.aggregate({ where: { mechanicId: mechanic.id }, _sum: { mechanicPayable: true, commissionAmount: true } }),
    ]);
    return {
      jobsCompleted: mechanic.jobsCompleted,
      balance: fmt(total._sum.amount ?? 0),
      unsettledBalance: fmt(unsettled._sum.amount ?? 0),
      totalEarned: fmt(commissions._sum.mechanicPayable ?? 0),
      totalCommission: fmt(commissions._sum.commissionAmount ?? 0),
      entries: entries.map((e) => ({ id: e.id, entryType: e.entryType, amount: fmt(e.amount), bookingNo: e.booking?.bookingNo ?? null, memo: e.memo, occurredAt: e.occurredAt.toISOString() })),
      settlements: settlements.map(view),
    };
  }

  private async unsettled(db: DbClient, mechanicId: string, upTo: Date) {
    return db.ledgerEntry.findMany({ where: { mechanicId, settlementId: null, occurredAt: { lte: upTo } }, orderBy: { occurredAt: 'asc' } });
  }

  /** Proposes a settlement from everything not yet settled up to now. Nothing is changed until it is approved. */
  async create(auth: AuthContext, mechanicId: string, meta: RequestMeta) {
    const mechanic = await this.prisma.mechanic.findFirst({ where: { id: mechanicId, deletedAt: null } });
    if (!mechanic) throw new NotFoundException({ code: 'MECHANIC_NOT_FOUND', message: 'That mechanic was not found.' });
    const upTo = new Date();
    const entries = await this.unsettled(this.prisma, mechanicId, upTo);
    if (entries.length === 0) throw new UnprocessableEntityException({ code: 'NOTHING_TO_SETTLE', message: 'This mechanic has no unsettled ledger entries.' });
    const totals = totalsOfEntries(entries);
    const first = entries[0]!.occurredAt;
    const periodEnd = upTo > first ? upTo : new Date(first.getTime() + 1);

    const settlement = await this.prisma.$transaction(async (tx) => {
      const created = await tx.settlement.create({
        data: { mechanicId, periodStart: first, periodEnd, payableTotal: totals.payable, receivableTotal: totals.receivable, netAmount: totals.net },
        include: { mechanic: { select: { fullName: true } } },
      });
      await this.audit.record(tx, { actor: auth, meta, action: 'settlement.create', entityType: 'settlement', entityId: created.id, after: { mechanicId, net: fmt(totals.net), entries: entries.length } });
      return created;
    });
    return view(settlement);
  }

  private async lockSettlement(tx: DbClient, id: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM settlements WHERE id = ${id}::uuid FOR UPDATE`;
    if (rows.length === 0) throw new NotFoundException({ code: 'SETTLEMENT_NOT_FOUND', message: 'That settlement was not found.' });
    return tx.settlement.findUniqueOrThrow({ where: { id } });
  }

  /**
   * Approving locks in exactly the entries the draft was computed from: they are stamped with this settlement
   * (a one-time change the database allows). If the ledger moved since the draft was made, it is refused, not guessed.
   */
  async approve(auth: AuthContext, id: string, meta: RequestMeta) {
    await this.prisma.$transaction(async (tx) => {
      const settlement = await this.lockSettlement(tx, id);
      if (settlement.status !== SettlementStatus.DRAFT) throw new ConflictException({ code: 'SETTLEMENT_NOT_DRAFT', message: 'Only a draft settlement can be approved.' });
      const entries = await this.unsettled(tx, settlement.mechanicId, settlement.periodEnd);
      const totals = totalsOfEntries(entries);
      if (!totals.payable.equals(settlement.payableTotal) || !totals.receivable.equals(settlement.receivableTotal)) {
        throw new ConflictException({ code: 'SETTLEMENT_STALE', message: 'The ledger changed after this draft was made. Create a new settlement.' });
      }
      await tx.ledgerEntry.updateMany({ where: { id: { in: entries.map((e) => e.id) }, settlementId: null }, data: { settlementId: id } });
      await tx.settlement.update({ where: { id }, data: { status: SettlementStatus.APPROVED, approvedById: auth.userId, approvedAt: new Date() } });
      await this.audit.record(tx, { actor: auth, meta, action: 'settlement.approve', entityType: 'settlement', entityId: id, after: { entries: entries.length, net: fmt(settlement.netAmount) } });
    });
    return this.get(id);
  }

  /** Records that the payout happened (or, when the mechanic owed money, that they paid it) and zeroes the balance. */
  async markPaid(auth: AuthContext, id: string, payoutReference: string, meta: RequestMeta) {
    await this.prisma.$transaction(async (tx) => {
      const settlement = await this.lockSettlement(tx, id);
      if (settlement.status !== SettlementStatus.APPROVED) throw new ConflictException({ code: 'SETTLEMENT_NOT_APPROVED', message: 'Approve the settlement before marking it paid.' });
      const now = new Date();
      await tx.settlement.update({ where: { id }, data: { status: SettlementStatus.PAID, paidAt: now, payoutReference } });
      if (!settlement.netAmount.isZero()) {
        // The reversing entry that brings the running balance back to zero for what was settled.
        await tx.ledgerEntry.create({
          data: { mechanicId: settlement.mechanicId, entryType: LedgerEntryType.PAYOUT, amount: settlement.netAmount.neg(), settlementId: id, occurredAt: now, memo: `Settlement paid (${payoutReference})` },
        });
      }
      await this.audit.record(tx, { actor: auth, meta, action: 'settlement.pay', entityType: 'settlement', entityId: id, after: { payoutReference, net: fmt(settlement.netAmount) } });
    });
    return this.get(id);
  }

  async get(id: string) {
    const s = await this.prisma.settlement.findUnique({
      where: { id },
      include: { mechanic: { select: { fullName: true } }, ledgerEntries: { orderBy: { occurredAt: 'asc' }, include: { booking: { select: { bookingNo: true } } } } },
    });
    if (!s) throw new NotFoundException({ code: 'SETTLEMENT_NOT_FOUND', message: 'That settlement was not found.' });
    return {
      ...view(s),
      entries: s.ledgerEntries.map((e) => ({ id: e.id, entryType: e.entryType, amount: fmt(e.amount), bookingNo: e.booking?.bookingNo ?? null, memo: e.memo, occurredAt: e.occurredAt.toISOString() })),
    };
  }

  async list(query: { status?: SettlementStatus; mechanicId?: string; cursor?: string; limit?: number }) {
    const limit = query.limit ?? 25;
    const rows = await this.prisma.settlement.findMany({
      where: { ...(query.status ? { status: query.status } : {}), ...(query.mechanicId ? { mechanicId: query.mechanicId } : {}), ...(query.cursor ? olderThan(decodeCursor(query.cursor)) : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: { mechanic: { select: { fullName: true } } },
    });
    const page = toPage(rows, limit);
    return { items: page.items.map(view), nextCursor: page.nextCursor };
  }
}

