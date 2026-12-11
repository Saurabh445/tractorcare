import { Injectable, Logger } from '@nestjs/common';
import type { MaintenanceTask, Prisma } from '../../generated/prisma/client.js';
import { PrismaService, type DbClient } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { IntelligenceService } from '../tractor-intelligence/intelligence.service.js';
import type { TractorProfile } from '../tractor-intelligence/profile-types.js';
import type { Reminder } from '../tractor-intelligence/reminders.js';
import { tractorName } from './campaigns.service.js';
import { categoryOfTask, dueKeyOf, dueText, maintenanceKey, nextMaintenance, nextMaintenanceMessage, reminderMessage } from './messaging-rules.js';

const PAGE = 30;
const isDue = (r: Reminder) => r.status === 'DUE' || r.status === 'OVERDUE';

export interface ScanResult {
  tractors: number;
  created: number;
  outdated: number;
  archived: number;
}

/**
 * Automatic maintenance suggestions. The scan works out every catalogue tractor's reminders from its own model's rules,
 * its meter and its service history (the same calculation the apps show), and records one suggestion per job that has
 * fallen due. Nothing reaches a customer until an admin approves it. When the job is done (or the due point changes), a
 * waiting suggestion becomes OUTDATED and a reminder already sent is archived, so the customer is never told to do
 * something they have just done.
 */
@Injectable()
export class SuggestionsService {
  private readonly log = new Logger('MaintenanceScan');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly intelligence: IntelligenceService,
  ) {}

  async scan(options: { tractorIds?: string[] } = {}): Promise<ScanResult> {
    const tractors = await this.prisma.tractor.findMany({
      where: {
        deletedAt: null,
        tractorModelId: { not: null },
        customer: { deletedAt: null, user: { status: 'ACTIVE', deletedAt: null } },
        ...(options.tractorIds ? { id: { in: options.tractorIds } } : {}),
        // Without a routine job on record nothing can be worked out (NO_HISTORY), so only tractors with history are looked
        // at, plus any with a suggestion or a reminder still open (those may need to be made outdated).
        OR: [
          { serviceRecords: { some: { task: { not: null } } } },
          { suggestions: { some: { status: { in: ['PENDING', 'SENT'] }, outdatedReason: null } } },
          { notifications: { some: { archivedAt: null, dedupeKey: { startsWith: 'm:' } } } },
        ],
      },
      select: { id: true, customer: { select: { userId: true } } },
    });
    const prefs = await this.notifications.preferencesOf(this.prisma, [...new Set(tractors.map((t) => t.customer.userId))]);
    const total: ScanResult = { tractors: tractors.length, created: 0, outdated: 0, archived: 0 };
    for (const t of tractors) {
      try {
        const profile = await this.intelligence.profileForTractor(this.prisma, t.id);
        const r = await this.reconcile(this.prisma, t.id, profile);
        total.outdated += r.outdated;
        total.archived += r.archived;
        if (!prefs.get(t.customer.userId)!.maintenance) continue; // they asked not to be reminded: suggest nothing
        total.created += await this.suggest(this.prisma, t.id, profile);
      } catch (error) {
        this.log.warn(`Tractor ${t.id} skipped: ${error instanceof Error ? error.message : 'unknown error'}`);
      }
    }
    return total;
  }

  /** One suggestion per job due on this tractor that has none for the same due point. Returns how many were new. */
  private async suggest(db: DbClient, tractorId: string, profile: TractorProfile): Promise<number> {
    const name = `${profile.tractor.brand} ${profile.tractor.model}`.trim();
    const rows: Prisma.MaintenanceSuggestionCreateManyInput[] = [];
    for (const r of profile.maintenance.reminders.filter(isDue)) {
      const key = dueKeyOf(r);
      if (!key) continue;
      const text = reminderMessage(name, r);
      rows.push({
        tractorId,
        task: r.task as MaintenanceTask,
        dueKey: key,
        dueStatus: r.status,
        dueAtHours: r.dueAtHours,
        dueOn: r.dueOn ? new Date(`${r.dueOn}T00:00:00.000Z`) : null,
        basis: r.verified ? 'VERIFIED_TECHNICAL' : 'SUPPLIED_DATA',
        ruleSource: r.source,
        title: text.title,
        body: text.body,
      });
    }
    if (rows.length === 0) return 0;
    return (await db.maintenanceSuggestion.createMany({ data: rows, skipDuplicates: true })).count;
  }

  /**
   * Brings suggestions and sent reminders in line with what is due now. A waiting suggestion whose due point is no longer
   * current becomes OUTDATED; a reminder already sent for one is archived (hidden from the inbox, kept in history).
   */
  async reconcile(db: DbClient, tractorId: string, profile: TractorProfile): Promise<{ outdated: number; archived: number }> {
    const current = new Set(profile.maintenance.reminders.filter(isDue).map((r) => `${r.task}|${dueKeyOf(r)}`));
    const open = await db.maintenanceSuggestion.findMany({ where: { tractorId, status: { in: ['PENDING', 'SENT'] }, outdatedReason: null }, select: { id: true, task: true, dueKey: true, status: true } });
    const stale = open.filter((s) => !current.has(`${s.task}|${s.dueKey}`));
    let archived = 0;
    for (const s of stale) {
      await db.maintenanceSuggestion.update({
        where: { id: s.id },
        data: s.status === 'PENDING' ? { status: 'OUTDATED', outdatedReason: 'No longer due: the job was done or the readings changed' } : { outdatedReason: 'Done after the reminder was sent' },
      });
      // Reminders for this due point, from the scan or from an admin's recommendation (they share the key), are archived.
      archived += (await db.notification.updateMany({ where: { dedupeKey: maintenanceKey(tractorId, s.task, s.dueKey), archivedAt: null }, data: { archivedAt: new Date() } })).count;
    }
    // A recommendation sent with a maintenance job but no suggestion behind it is archived the same way once it is done.
    const sent = await db.notification.findMany({ where: { tractorId, archivedAt: null, dedupeKey: { startsWith: `m:${tractorId}:` } }, select: { id: true, dedupeKey: true } });
    const done = sent.filter((n) => {
      const [, , task, key] = n.dedupeKey!.split(':');
      return !current.has(`${task}|${key}`);
    });
    if (done.length) archived += (await db.notification.updateMany({ where: { id: { in: done.map((n) => n.id) } }, data: { archivedAt: new Date() } })).count;
    return { outdated: stale.filter((s) => s.status === 'PENDING').length, archived };
  }

  async list(status: 'PENDING' | 'SENT' | 'DISMISSED' | 'OUTDATED' = 'PENDING', page = 1) {
    const where = { status };
    const [total, rows, counts] = await Promise.all([
      this.prisma.maintenanceSuggestion.count({ where }),
      this.prisma.maintenanceSuggestion.findMany({
        where,
        orderBy: [{ dueStatus: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * PAGE,
        take: PAGE,
        include: {
          decidedBy: { select: { email: true } },
          tractor: { select: { id: true, engineHours: true, registrationNumber: true, brandOther: true, modelOther: true, tractorModel: { select: { name: true, brand: { select: { name: true } } } }, customer: { select: { id: true, fullName: true, user: { select: { phone: true } } } } } },
        },
      }),
      this.prisma.maintenanceSuggestion.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    return {
      total,
      page,
      pageSize: PAGE,
      byStatus: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
      items: rows.map((s) => ({
        id: s.id,
        task: s.task,
        dueStatus: s.dueStatus,
        due: dueText({ dueAtHours: s.dueAtHours !== null ? Number(s.dueAtHours) : null, dueOn: s.dueOn ? s.dueOn.toISOString().slice(0, 10) : null }),
        basis: s.basis,
        ruleSource: s.ruleSource,
        title: s.title,
        body: s.body,
        status: s.status,
        outdatedReason: s.outdatedReason,
        decidedBy: s.decidedBy?.email ?? null,
        decidedAt: s.decidedAt?.toISOString() ?? null,
        createdAt: s.createdAt.toISOString(),
        tractor: { id: s.tractor.id, name: tractorName(s.tractor), registration: s.tractor.registrationNumber, engineHours: Number(s.tractor.engineHours) },
        customer: { id: s.tractor.customer.id, name: s.tractor.customer.fullName, phone: s.tractor.customer.user.phone },
      })),
    };
  }

  /**
   * Sends the chosen suggestions. Each is checked again first: one that is no longer due becomes OUTDATED instead, and a
   * customer who switched reminders off since is not messaged. A reminder an admin's recommendation already delivered for
   * the same due point is not sent twice (same dedupe key).
   */
  async approve(ids: string[], actor: AuthContext, meta: RequestMeta) {
    const result = { sent: 0, alreadySent: 0, outdated: 0, optedOut: 0, skipped: 0 };
    for (const id of ids) {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM maintenance_suggestions WHERE id = ${id}::uuid FOR UPDATE`;
        const s = await tx.maintenanceSuggestion.findUnique({ where: { id }, include: { tractor: { select: { id: true, deletedAt: true, customer: { select: { userId: true } } } } } });
        if (!s || s.status !== 'PENDING' || s.tractor.deletedAt) {
          result.skipped++;
          return;
        }
        const profile = await this.intelligence.profileForTractor(tx, s.tractorId);
        const r = profile.maintenance.reminders.find((x) => x.task === s.task && isDue(x) && dueKeyOf(x) === s.dueKey);
        if (!r) {
          await tx.maintenanceSuggestion.update({ where: { id }, data: { status: 'OUTDATED', outdatedReason: 'No longer due when it was approved', decidedById: actor.userId, decidedAt: new Date() } });
          result.outdated++;
          return;
        }
        const userId = s.tractor.customer.userId;
        if (!(await this.notifications.preferencesOf(tx, [userId])).get(userId)!.maintenance) {
          await tx.maintenanceSuggestion.update({ where: { id }, data: { status: 'DISMISSED', outdatedReason: 'The customer has switched maintenance reminders off', decidedById: actor.userId, decidedAt: new Date() } });
          result.optedOut++;
          return;
        }
        const name = `${profile.tractor.brand} ${profile.tractor.model}`.trim();
        const text = reminderMessage(name, r);
        const created = await this.notifications.createRich(tx, [
          {
            userId,
            type: 'MAINTENANCE_REMINDER',
            title: text.title,
            body: text.body,
            category: categoryOfTask(s.task),
            priority: r.status === 'OVERDUE' ? 'HIGH' : 'NORMAL',
            suggestionId: s.id,
            tractorId: s.tractorId,
            basis: r.verified ? 'VERIFIED_TECHNICAL' : 'SUPPLIED_DATA',
            dedupeKey: maintenanceKey(s.tractorId, s.task, s.dueKey),
            data: { tractorName: name, task: s.task, ruleSource: r.source, action: { kind: 'BOOK_SERVICE', label: 'Book service', data: { requestKind: 'SERVICING', tractorId: s.tractorId, task: s.task } } },
          },
        ]);
        await tx.maintenanceSuggestion.update({ where: { id }, data: { status: 'SENT', decidedById: actor.userId, decidedAt: new Date(), title: text.title, body: text.body } });
        await this.audit.record(tx, { actor, meta, action: 'messaging.suggestion_send', entityType: 'maintenance_suggestion', entityId: id, after: { task: s.task, dueKey: s.dueKey, duplicate: created === 0 } });
        if (created === 1) result.sent++;
        else result.alreadySent++;
      });
    }
    return result;
  }

  async dismiss(ids: string[], reason: string, actor: AuthContext, meta: RequestMeta) {
    const result = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.maintenanceSuggestion.updateMany({ where: { id: { in: ids }, status: 'PENDING' }, data: { status: 'DISMISSED', outdatedReason: reason, decidedById: actor.userId, decidedAt: new Date() } });
      for (const id of ids) await this.audit.record(tx, { actor, meta, action: 'messaging.suggestion_dismiss', entityType: 'maintenance_suggestion', entityId: id, after: { reason } });
      return changed.count;
    });
    return { dismissed: result };
  }

  /**
   * Called in the transaction that completes a job: the tractor's reminders are worked out again from the new history,
   * what was due and is now done stops being suggested or shown, and the customer is told when the next routine job falls
   * due (when that can be worked out, and unless they switched maintenance reminders off).
   */
  async afterServiceCompleted(db: DbClient, booking: { id: string; bookingNo: string; tractorId: string }): Promise<void> {
    const tractor = await db.tractor.findUnique({ where: { id: booking.tractorId }, select: { tractorModelId: true, customer: { select: { userId: true } } } });
    if (!tractor?.tractorModelId) return;
    const profile = await this.intelligence.profileForTractor(db, booking.tractorId);
    await this.reconcile(db, booking.tractorId, profile);
    const next = nextMaintenance(profile.maintenance.reminders, profile.tractor.engineHours);
    if (!next) return;
    const userId = tractor.customer.userId;
    if (!(await this.notifications.preferencesOf(db, [userId])).get(userId)!.maintenance) return;
    const name = `${profile.tractor.brand} ${profile.tractor.model}`.trim();
    const text = nextMaintenanceMessage(name, booking.bookingNo, next);
    await this.notifications.createRich(db, [
      {
        userId,
        type: 'NEXT_MAINTENANCE',
        title: text.title,
        body: text.body,
        category: categoryOfTask(next.task),
        priority: 'NORMAL',
        tractorId: booking.tractorId,
        basis: next.verified ? 'VERIFIED_TECHNICAL' : 'SUPPLIED_DATA',
        dedupeKey: `next:${booking.id}`,
        data: { bookingId: booking.id, bookingNo: booking.bookingNo, tractorName: name, task: next.task, ruleSource: next.source, action: { kind: 'VIEW_TRACTOR', label: 'View tractor', data: { tractorId: booking.tractorId, task: next.task } } },
      },
    ]);
  }
}
