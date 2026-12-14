/**
 * The one place an engine-hour reading is written, corrected, withdrawn or checked. Plain functions over a database client
 * (not a Nest provider) so the people module (add a tractor), this module (customer and mechanic updates) and the usage
 * analytics module all write readings the same way without importing each other.
 *
 * Callers pass a transaction client: the tractor row is locked first, so two submissions for one tractor are handled one
 * after the other (the second sees the first and is recognised as a duplicate, or checked against it).
 */
import { ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { money } from '../../common/money.js';
import type { HourReadingOrigin, HourReadingVerification, HourSource, TractorHourReading } from '../../generated/prisma/client.js';
import type { DbClient } from '../../prisma/prisma.service.js';
import { checkNewReading, correctionOutOfBounds, parseBoundaries, USAGE_DEFAULTS, type PreviousReading, type UsageSettings } from './hour-rules.js';

/** The same figure from the same kind of person this soon after is a double submission, not a new reading. */
const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;

/** The `usage.*` settings, with the documented stand-ins for any an admin has not set. */
export async function usageSettings(db: DbClient): Promise<UsageSettings & { isDefault: Record<keyof UsageSettings, boolean> }> {
  const rows = await db.platformSetting.findMany({ where: { key: { startsWith: 'usage.' } } });
  const get = (k: string) => rows.find((r) => r.key === k)?.value;
  const hr = typeof get('usage.hour_ranges') === 'string' ? parseBoundaries(get('usage.hour_ranges') as string) : null;
  const hp = typeof get('usage.hp_ranges') === 'string' ? parseBoundaries(get('usage.hp_ranges') as string, 1000) : null;
  const stale = get('usage.stale_after_days');
  const warn = get('usage.warn_hours_per_day');
  return {
    hourRanges: hr ?? USAGE_DEFAULTS.hourRanges,
    hpRanges: hp ?? USAGE_DEFAULTS.hpRanges,
    staleAfterDays: typeof stale === 'number' ? stale : USAGE_DEFAULTS.staleAfterDays,
    warnHoursPerDay: typeof warn === 'number' ? warn : USAGE_DEFAULTS.warnHoursPerDay,
    isDefault: { hourRanges: !hr, hpRanges: !hp, staleAfterDays: typeof stale !== 'number', warnHoursPerDay: typeof warn !== 'number' },
  };
}

async function lockTractor(db: DbClient, tractorId: string) {
  const rows = await db.$queryRaw<{ id: string; customer_id: string; engine_hours: string; engine_hours_updated_at: Date | null }[]>`
    SELECT id, customer_id, engine_hours::text, engine_hours_updated_at FROM tractors WHERE id = ${tractorId}::uuid AND deleted_at IS NULL FOR UPDATE`;
  const t = rows[0];
  if (!t) throw new NotFoundException({ code: 'TRACTOR_NOT_FOUND', message: 'That tractor was not found.' });
  return { id: t.id, customerId: t.customer_id, engineHours: Number(t.engine_hours), engineHoursUpdatedAt: t.engine_hours_updated_at };
}

const activeOrder = [{ readingAt: 'desc' as const }, { createdAt: 'desc' as const }];

/** The latest counted reading of a tractor, or null. */
export function latestActive(db: DbClient, tractorId: string) {
  return db.tractorHourReading.findFirst({ where: { tractorId, status: 'ACTIVE' }, orderBy: activeOrder });
}

export interface RecordInput {
  tractorId: string;
  hours: number;
  source: HourSource;
  origin: HourReadingOrigin;
  userId: string | null;
  bookingId?: string | null;
  clientRef?: string | null;
  /** The person confirmed an unusual reading after being warned. */
  confirmed?: boolean;
  now?: Date;
}

export interface RecordResult {
  reading: TractorHourReading;
  /** True when this was a repeat of a submission already saved: nothing new was written. */
  duplicate: boolean;
  flagged: boolean;
}

export async function recordReading(db: DbClient, input: RecordInput): Promise<RecordResult> {
  const now = input.now ?? new Date();
  const tractor = await lockTractor(db, input.tractorId);

  if (input.clientRef) {
    const same = await db.tractorHourReading.findUnique({ where: { tractorId_clientRef: { tractorId: input.tractorId, clientRef: input.clientRef } } });
    if (same) return { reading: same, duplicate: true, flagged: same.flagReason !== null };
  }
  const last = await latestActive(db, input.tractorId);
  const hours = money(input.hours);
  if (last && last.hours.eq(hours) && last.source === input.source && now.getTime() - last.createdAt.getTime() < DUPLICATE_WINDOW_MS) {
    return { reading: last, duplicate: true, flagged: last.flagReason !== null };
  }

  const settings = await usageSettings(db);
  // A figure saved before readings were kept (no reading row) has no date and was never checked: it is compared, but a
  // lower reading only needs confirming rather than being refused, since there is no history to correct.
  const legacy = !last && tractor.engineHours > 0 ? { hours: tractor.engineHours, at: tractor.engineHoursUpdatedAt } : null;
  const previous: PreviousReading | null = last ? { hours: Number(last.hours), at: last.readingAt } : legacy;
  const needsConfirmation = input.source === 'CUSTOMER';
  const belowLegacy = legacy !== null && input.hours < legacy.hours;
  let check = checkNewReading({ hours: input.hours, previous: belowLegacy ? null : previous, now, warnHoursPerDay: settings.warnHoursPerDay, confirmed: Boolean(input.confirmed), needsConfirmation });
  if (check.ok && belowLegacy) {
    const flag = `Lower than the undated figure of ${legacy.hours} h on file from before readings were kept.`;
    check = needsConfirmation && !input.confirmed ? { ok: false, code: 'HOURS_CONFIRM_REQUIRED', message: 'This is lower than the hours we have on file. Check the meter and confirm the reading.', warning: flag } : { ok: true, flag };
  }
  if (!check.ok) {
    throw new UnprocessableEntityException(check.code === 'HOURS_CONFIRM_REQUIRED' ? { code: check.code, message: check.message, context: { warning: check.warning } } : { code: check.code, message: check.message });
  }

  let reading: TractorHourReading;
  try {
    reading = await db.tractorHourReading.create({
      data: {
        tractorId: input.tractorId,
        customerId: tractor.customerId,
        hours,
        previousHours: previous ? money(previous.hours) : null,
        deltaHours: previous ? hours.minus(previous.hours) : null,
        source: input.source,
        origin: input.origin,
        // A mechanic reads the meter in person at the job.
        verification: input.source === 'MECHANIC' ? 'VERIFIED' : 'UNVERIFIED',
        flagReason: check.flag,
        clientRef: input.clientRef ?? null,
        recordedById: input.userId,
        bookingId: input.bookingId ?? null,
        readingAt: now,
        createdAt: now,
      },
    });
  } catch (error) {
    // Only reachable without a lock (a non-transaction client): the same submission raced in.
    const same = input.clientRef ? await db.tractorHourReading.findUnique({ where: { tractorId_clientRef: { tractorId: input.tractorId, clientRef: input.clientRef } } }) : null;
    if (same) return { reading: same, duplicate: true, flagged: same.flagReason !== null };
    throw error;
  }
  await db.tractor.update({ where: { id: input.tractorId }, data: { engineHours: hours, engineHoursUpdatedAt: now } });
  return { reading, duplicate: false, flagged: check.flag !== null };
}

/** Recomputes "previous reading" and "difference" along the counted readings, and the tractor's current figure. */
export async function recomputeChain(db: DbClient, tractorId: string): Promise<void> {
  const active = await db.tractorHourReading.findMany({ where: { tractorId, status: 'ACTIVE' }, orderBy: [{ readingAt: 'asc' }, { createdAt: 'asc' }] });
  let prev: TractorHourReading | null = null;
  for (const r of active) {
    const previousHours = prev ? prev.hours : null;
    const deltaHours = prev ? r.hours.minus(prev.hours) : null;
    const same = (a: { eq(b: unknown): boolean } | null, b: unknown) => (a === null ? b === null : b !== null && a.eq(b));
    if (!same(r.previousHours, previousHours) || !same(r.deltaHours, deltaHours)) {
      await db.tractorHourReading.update({ where: { id: r.id }, data: { previousHours, deltaHours } });
    }
    prev = r;
  }
  await db.tractor.update({ where: { id: tractorId }, data: prev ? { engineHours: prev.hours, engineHoursUpdatedAt: prev.readingAt } : { engineHours: money(0), engineHoursUpdatedAt: null } });
}

async function activeReading(db: DbClient, readingId: string) {
  const r = await db.tractorHourReading.findUnique({ where: { id: readingId }, include: { tractor: { select: { customerId: true, deletedAt: true } } } });
  if (!r || r.tractor.deletedAt) throw new NotFoundException({ code: 'READING_NOT_FOUND', message: 'That reading was not found.' });
  if (r.status !== 'ACTIVE') throw new ConflictException({ code: 'READING_NOT_ACTIVE', message: 'That reading was already corrected or withdrawn.' });
  return r;
}

export interface CorrectInput {
  readingId: string;
  hours: number;
  reason: string;
  userId: string;
  /** CUSTOMER: only their own tractor's latest reading, and not one a mechanic took. ADMIN: any counted reading. */
  by: 'CUSTOMER' | 'ADMIN';
  /** For a customer: the customer id that must own the tractor. */
  customerId?: string;
}

/**
 * Replaces a wrong reading. The wrong one is kept (status CORRECTED) and a new CORRECTION reading takes its place in time,
 * so the history shows both. The corrected figure must still fit between its neighbours: the meter only counts up.
 */
export async function correctReading(db: DbClient, input: CorrectInput): Promise<{ wrong: TractorHourReading; correction: TractorHourReading }> {
  const first = await activeReading(db, input.readingId);
  await lockTractor(db, first.tractorId);
  const target = await activeReading(db, input.readingId); // re-read under the lock
  if (input.by === 'CUSTOMER') {
    if (target.tractor.customerId !== input.customerId) throw new NotFoundException({ code: 'READING_NOT_FOUND', message: 'That reading was not found.' });
    if (target.source === 'MECHANIC') {
      throw new UnprocessableEntityException({ code: 'READING_VERIFIED', message: 'A mechanic read this off the meter. If it is wrong, contact support and we will check it.' });
    }
    const latest = await latestActive(db, target.tractorId);
    if (latest?.id !== target.id) {
      throw new UnprocessableEntityException({ code: 'ONLY_LATEST_CORRECTABLE', message: 'Only the latest reading can be corrected from the app. Contact support for an older one.' });
    }
  }
  const order = { readingAt: target.readingAt, createdAt: target.createdAt };
  const before = await db.tractorHourReading.findFirst({
    where: { tractorId: target.tractorId, status: 'ACTIVE', id: { not: target.id }, OR: [{ readingAt: { lt: order.readingAt } }, { readingAt: order.readingAt, createdAt: { lt: order.createdAt } }] },
    orderBy: activeOrder,
  });
  const after = await db.tractorHourReading.findFirst({
    where: { tractorId: target.tractorId, status: 'ACTIVE', id: { not: target.id }, OR: [{ readingAt: { gt: order.readingAt } }, { readingAt: order.readingAt, createdAt: { gt: order.createdAt } }] },
    orderBy: [{ readingAt: 'asc' }, { createdAt: 'asc' }],
  });
  const hours = money(input.hours);
  if (hours.eq(target.hours)) throw new UnprocessableEntityException({ code: 'CORRECTION_SAME', message: 'That is the figure already recorded.' });
  const out = correctionOutOfBounds(input.hours, before ? Number(before.hours) : null, after ? Number(after.hours) : null);
  if (out) throw new UnprocessableEntityException({ code: 'CORRECTION_OUT_OF_BOUNDS', message: out });

  const now = new Date();
  const wrong = await db.tractorHourReading.update({ where: { id: target.id }, data: { status: 'CORRECTED' } });
  const verification: HourReadingVerification = input.by === 'ADMIN' ? 'VERIFIED' : 'UNVERIFIED';
  const correction = await db.tractorHourReading.create({
    data: {
      tractorId: target.tractorId,
      customerId: target.customerId,
      hours,
      source: input.by,
      origin: 'CORRECTION',
      verification,
      correctsReadingId: target.id,
      correctionReason: input.reason,
      recordedById: input.userId,
      bookingId: target.bookingId,
      readingAt: target.readingAt,
      createdAt: now,
      ...(input.by === 'ADMIN' ? { reviewedById: input.userId, reviewedAt: now } : {}),
    },
  });
  await recomputeChain(db, target.tractorId);
  // Re-read: the recompute just filled in its previous reading and difference.
  return { wrong, correction: await db.tractorHourReading.findUniqueOrThrow({ where: { id: correction.id } }) };
}

/** An admin withdraws a reading that cannot be right and has no correct figure to replace it (kept, but not counted). */
export async function voidReading(db: DbClient, input: { readingId: string; reason: string; userId: string }): Promise<TractorHourReading> {
  const first = await activeReading(db, input.readingId);
  await lockTractor(db, first.tractorId);
  await activeReading(db, input.readingId);
  const row = await db.tractorHourReading.update({ where: { id: input.readingId }, data: { status: 'VOIDED', reviewNote: input.reason, reviewedById: input.userId, reviewedAt: new Date() } });
  await recomputeChain(db, first.tractorId);
  return row;
}

/** An admin confirms a reading is right (for example after calling the owner). Clears it from the review list. */
export async function verifyReading(db: DbClient, input: { readingId: string; note?: string | null; userId: string }): Promise<TractorHourReading> {
  const r = await activeReading(db, input.readingId);
  return db.tractorHourReading.update({ where: { id: r.id }, data: { verification: 'VERIFIED', reviewNote: input.note ?? r.reviewNote, reviewedById: input.userId, reviewedAt: new Date() } });
}

/** The public shape of a reading, for the apps and the dashboard. */
export function readingView(r: TractorHourReading & { recordedBy?: { email: string | null; role: string } | null; reviewedBy?: { email: string | null } | null }) {
  return {
    id: r.id,
    hours: Number(r.hours),
    previousHours: r.previousHours === null ? null : Number(r.previousHours),
    deltaHours: r.deltaHours === null ? null : Number(r.deltaHours),
    source: r.source,
    origin: r.origin,
    status: r.status,
    verification: r.verification,
    flagReason: r.flagReason,
    reviewed: r.reviewedAt !== null,
    correctsReadingId: r.correctsReadingId,
    correctionReason: r.correctionReason,
    reviewNote: r.reviewNote,
    bookingId: r.bookingId,
    /** A photo of the meter taken with the reading, if the owner added one. */
    photoUrl: r.photoFileId ? `/files/${r.photoFileId}` : null,
    at: r.readingAt.toISOString(),
    recordedAt: r.createdAt.toISOString(),
  };
}
export type ReadingView = ReturnType<typeof readingView>;
