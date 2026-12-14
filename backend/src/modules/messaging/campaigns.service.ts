import { ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { FileSensitivity, Prisma, type MaintenanceTask, type NotificationCampaign } from '../../generated/prisma/client.js';
import { PrismaService, type DbClient } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext, RequestMeta } from '../auth/auth.types.js';
import { FilesService } from '../files/files.service.js';
import { NotificationsService, type Preferences } from '../notifications/notifications.service.js';
import { IntelligenceService } from '../tractor-intelligence/intelligence.service.js';
import { fileUrl } from '../tractors/tractors.service.js';
import type { Reminder } from '../tractor-intelligence/reminders.js';
import type { CampaignDto, CampaignQueryDto } from './messaging.dto.js';
import {
  ACTION_DEFAULT_LABEL,
  campaignProblems,
  dedupeKey,
  dueKeyOf,
  dueText,
  hasFilters,
  isEmptyAudience,
  nextRunAfter,
  personalise,
  tractorFilterWhere,
  TRACTOR_ACTIONS,
  type Audience,
  type BasisName,
  type MessageActionName,
} from './messaging-rules.js';

/** No campaign may reach more people than this in one run (a mistake in a filter should not message everyone twice over). */
export const MAX_RECIPIENTS = 5000;
const TX = { timeout: 120_000, maxWait: 10_000 } as const;
const PAGE = 25;

const tractorSelect = {
  id: true,
  customerId: true,
  tractorModelId: true,
  tractorVariantId: true,
  brandOther: true,
  modelOther: true,
  engineHours: true,
  manufacturingYear: true,
  purchaseYear: true,
  registrationNumber: true,
  tractorModel: { select: { name: true, horsepower: true, brand: { select: { name: true } } } },
  tractorVariant: { select: { name: true, spec: { select: { engineHp: true } } } },
  customer: { select: { id: true, fullName: true, userId: true, user: { select: { phone: true } } } },
} satisfies Prisma.TractorSelect;
type TractorRow = Prisma.TractorGetPayload<{ select: typeof tractorSelect }>;

export const tractorName = (t: { brandOther: string | null; modelOther: string | null; tractorModel: { name: string; brand: { name: string } } | null }): string =>
  `${t.tractorModel?.brand.name ?? t.brandOther ?? ''} ${t.tractorModel?.name ?? t.modelOther ?? ''}`.trim() || 'tractor';

export interface Recipient {
  userId: string;
  customerId: string;
  customerName: string;
  tractor: TractorRow | null;
}

export type RecipientOutcome = 'SEND' | 'OPTED_OUT' | 'INCOMPATIBLE' | 'NOT_DUE';
export interface Evaluated extends Recipient {
  outcome: RecipientOutcome;
  /** Why it is not sent, in words an admin understands. */
  note: string | null;
  reminder: Reminder | null;
  basis: BasisName;
}

export interface Targeting {
  kind: 'CUSTOM' | 'RECOMMENDATION';
  audience: Audience;
  sparePartId?: string | null;
  maintenanceTask?: string | null;
  onlyWhenDue?: boolean;
  isPromotional?: boolean;
  basis?: BasisName;
}

/**
 * Admin-written messages and recommendations. A campaign goes DRAFT -> (PENDING_APPROVAL for a recommendation) ->
 * SCHEDULED -> SENT, or CANCELLED at any point before it is sent. Each run writes one row per person into `notifications`
 * with a dedupe key, so a person never receives the same run, or the same maintenance due point, twice.
 */
@Injectable()
export class CampaignsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly intelligence: IntelligenceService,
    private readonly files: FilesService,
  ) {}

  // ---------------------------------------------------------------------------------------------------- audience

  /** Who an audience means: one recipient per customer for a custom message, one per tractor for a recommendation. */
  /** The live tractors an audience covers (null: none, for an audience with no tractor in it at all). */
  private audienceTractors(a: Audience): Prisma.TractorWhereInput | null {
    const ors: Prisma.TractorWhereInput[] = [];
    if (a.tractorIds?.length) ors.push({ id: { in: a.tractorIds } });
    if (a.customerIds?.length) ors.push({ customerId: { in: a.customerIds } });
    if (hasFilters(a)) ors.push(tractorFilterWhere(a));
    else if (a.allCustomers) ors.push({});
    return ors.length ? { AND: [tractorFilterWhere({}), { OR: ors }] } : null;
  }

  async recipients(db: DbClient, t: Pick<Targeting, 'kind' | 'audience'>): Promise<Recipient[]> {
    const a = t.audience;
    if (isEmptyAudience(a)) return [];
    const where = this.audienceTractors(a);
    const tractors = where ? await db.tractor.findMany({ where, select: tractorSelect, orderBy: { createdAt: 'asc' }, take: MAX_RECIPIENTS + 1 }) : [];

    if (t.kind === 'RECOMMENDATION') {
      return tractors.map((tr) => ({ userId: tr.customer.userId, customerId: tr.customer.id, customerName: tr.customer.fullName, tractor: tr }));
    }

    // A custom message goes to each customer once. Customers chosen by name, or "everyone" with no filter, receive it
    // even when they have no tractor registered yet.
    const out = new Map<string, Recipient>();
    const byCustomer = new Map<string, TractorRow[]>();
    for (const tr of tractors) byCustomer.set(tr.customer.id, [...(byCustomer.get(tr.customer.id) ?? []), tr]);
    for (const [, list] of byCustomer) {
      const c = list[0]!.customer;
      out.set(c.id, { userId: c.userId, customerId: c.id, customerName: c.fullName, tractor: list.length === 1 ? list[0]! : null });
    }
    const direct: Prisma.CustomerWhereInput[] = [];
    if (a.customerIds?.length) direct.push({ id: { in: a.customerIds } });
    if (a.allCustomers && !hasFilters(a)) direct.push({});
    if (direct.length) {
      const customers = await db.customer.findMany({ where: { deletedAt: null, user: { status: 'ACTIVE', deletedAt: null }, OR: direct }, select: { id: true, fullName: true, userId: true }, take: MAX_RECIPIENTS + 1 });
      for (const c of customers) if (!out.has(c.id)) out.set(c.id, { userId: c.userId, customerId: c.id, customerName: c.fullName, tractor: null });
    }
    return [...out.values()];
  }

  /** The models and variants a part is listed for. Only exact ties count: a "family" or "group" match is not proof it fits. */
  async partFit(db: DbClient, sparePartId: string) {
    const part = await db.sparePart.findUnique({
      where: { id: sparePartId },
      select: { id: true, name: true, partNumber: true, fitments: { select: { tractorModelId: true, tractorVariantId: true } }, filterEntry: { select: { verificationStatus: true, fitments: { where: { tier: 'EXACT' }, select: { tractorModelId: true } } } } },
    });
    if (!part) throw new UnprocessableEntityException({ code: 'PART_NOT_FOUND', message: 'That part was not found.' });
    const models = new Set<string>();
    const variants = new Set<string>();
    for (const f of part.fitments) {
      if (f.tractorVariantId) variants.add(f.tractorVariantId);
      else if (f.tractorModelId) models.add(f.tractorModelId);
    }
    for (const f of part.filterEntry?.fitments ?? []) if (f.tractorModelId) models.add(f.tractorModelId);
    return { part, models, variants, verified: part.filterEntry?.verificationStatus === 'VERIFIED' };
  }

  /** Decides, for each recipient, whether it is sent and why not: preferences, compatibility, and (optionally) whether it is due. */
  async evaluate(db: DbClient, t: Targeting, list: Recipient[]): Promise<Evaluated[]> {
    const prefs = await this.notifications.preferencesOf(db, [...new Set(list.map((r) => r.userId))]);
    const fit = t.sparePartId ? await this.partFit(db, t.sparePartId) : null;
    const task = (t.maintenanceTask ?? null) as MaintenanceTask | null;
    const wanted: BasisName = t.kind === 'CUSTOM' ? 'MANUAL' : (t.basis ?? 'MANUAL');
    const out: Evaluated[] = [];
    for (const r of list) {
      const p: Preferences = prefs.get(r.userId)!;
      const base = { ...r, reminder: null, basis: wanted } as Evaluated;
      if (t.isPromotional && !p.promotional) {
        out.push({ ...base, outcome: 'OPTED_OUT', note: 'Has switched promotions off' });
        continue;
      }
      if (t.kind === 'RECOMMENDATION' && !p.maintenance) {
        out.push({ ...base, outcome: 'OPTED_OUT', note: 'Has switched recommendations off' });
        continue;
      }
      if (fit) {
        const tr = r.tractor;
        const fits = tr && ((tr.tractorVariantId && fit.variants.has(tr.tractorVariantId)) || (tr.tractorModelId && fit.models.has(tr.tractorModelId)));
        if (!fits) {
          out.push({ ...base, outcome: 'INCOMPATIBLE', note: tr?.tractorModelId ? 'The part is not listed for this model' : 'Tractor not in the catalogue' });
          continue;
        }
        if (wanted === 'VERIFIED_TECHNICAL' && !fit.verified) base.basis = 'SUPPLIED_DATA';
      }
      if (task) {
        if (!r.tractor?.tractorModelId) {
          out.push({ ...base, outcome: 'INCOMPATIBLE', note: 'Tractor not in the catalogue, so its maintenance rules are unknown' });
          continue;
        }
        const profile = await this.intelligence.profileForTractor(db, r.tractor.id);
        const reminder = profile.maintenance.reminders.find((x) => x.task === task) ?? null;
        if (!reminder) {
          out.push({ ...base, outcome: 'INCOMPATIBLE', note: 'No interval for this job on this model' });
          continue;
        }
        base.reminder = reminder;
        // A "verified" label is only kept for a tractor whose own rule was verified; otherwise it says where the rule came from.
        if (wanted === 'VERIFIED_TECHNICAL' && !reminder.verified) base.basis = 'SUPPLIED_DATA';
        if (t.onlyWhenDue && reminder.status !== 'DUE' && reminder.status !== 'OVERDUE') {
          out.push({ ...base, outcome: 'NOT_DUE', note: reminder.status === 'OK' ? 'Not due yet' : 'No service history to work it out from' });
          continue;
        }
      }
      out.push({ ...base, outcome: 'SEND', note: null });
    }
    return out;
  }

  async previewAudience(t: Targeting) {
    const list = await this.recipients(this.prisma, t);
    const where = isEmptyAudience(t.audience) ? null : this.audienceTractors(t.audience);
    const tractors = where ? await this.prisma.tractor.count({ where }) : 0;
    if (list.length > MAX_RECIPIENTS) return { tooMany: true, max: MAX_RECIPIENTS, total: list.length, send: 0, optedOut: 0, incompatible: 0, notDue: 0, verified: 0, tractors, customers: 0, sample: [] };
    const evaluated = await this.evaluate(this.prisma, t, list);
    const count = (o: RecipientOutcome) => evaluated.filter((e) => e.outcome === o).length;
    return {
      tooMany: false,
      // For the confirmation step: the tractors the audience covers, and the distinct people who will actually receive it
      // (a custom message goes to each customer once however many of their tractors were chosen).
      tractors,
      customers: new Set(evaluated.filter((e) => e.outcome === 'SEND').map((e) => e.customerId)).size,
      max: MAX_RECIPIENTS,
      total: evaluated.length,
      send: count('SEND'),
      optedOut: count('OPTED_OUT'),
      incompatible: count('INCOMPATIBLE'),
      notDue: count('NOT_DUE'),
      verified: evaluated.filter((e) => e.outcome === 'SEND' && e.basis === 'VERIFIED_TECHNICAL').length,
      sample: evaluated.slice(0, 40).map((e) => this.recipientView(e)),
    };
  }

  private recipientView(e: Evaluated) {
    return {
      customerId: e.customerId,
      customerName: e.customerName,
      tractor: e.tractor ? { id: e.tractor.id, name: tractorName(e.tractor), registration: e.tractor.registrationNumber, engineHours: Number(e.tractor.engineHours) } : null,
      outcome: e.outcome,
      note: e.note,
      basis: e.basis,
      due: e.reminder ? { status: e.reminder.status, text: dueText(e.reminder) } : null,
    };
  }

  // ------------------------------------------------------------------------------------------------------ editing

  private async must(id: string, db: DbClient = this.prisma): Promise<NotificationCampaign> {
    const c = await db.notificationCampaign.findUnique({ where: { id } });
    if (!c) throw new NotFoundException({ code: 'CAMPAIGN_NOT_FOUND', message: 'That message was not found.' });
    return c;
  }

  private async check(db: DbClient, d: CampaignDto | NotificationCampaign): Promise<void> {
    const audience = (d.audience ?? {}) as Audience;
    const partVerified = d.sparePartId ? (await this.partFit(db, d.sparePartId)).verified : null;
    const problems = campaignProblems(
      {
        kind: d.kind,
        category: d.category,
        title: d.title,
        body: d.body,
        action: (d.action ?? 'NONE') as MessageActionName,
        actionData: (d.actionData ?? null) as { requestKind?: string } | null,
        basis: (d.basis ?? 'MANUAL') as BasisName,
        audience,
        sparePartId: d.sparePartId ?? null,
        maintenanceTask: d.maintenanceTask ?? null,
        onlyWhenDue: d.onlyWhenDue ?? false,
        scheduledFor: d.scheduledFor ?? null,
        repeatEveryDays: d.repeatEveryDays ?? null,
        repeatUntil: d.repeatUntil ?? null,
      },
      { now: new Date(), partVerified, scheduleVerified: null },
    );
    if (problems.length) throw new UnprocessableEntityException({ code: 'CAMPAIGN_INVALID', message: problems.join(' '), errors: problems.map((message) => ({ message })) });
  }

  private data(dto: CampaignDto): Omit<Prisma.NotificationCampaignUncheckedCreateInput, 'createdById'> {
    const action = (dto.action ?? 'NONE') as MessageActionName;
    return {
      kind: dto.kind,
      category: dto.category as Prisma.NotificationCampaignUncheckedCreateInput['category'],
      priority: dto.priority ?? 'NORMAL',
      title: dto.title.trim(),
      body: dto.body.trim(),
      action,
      actionLabel: action === 'NONE' ? null : (dto.actionLabel?.trim() || ACTION_DEFAULT_LABEL[action]),
      actionData: dto.actionData ? (dto.actionData as Prisma.InputJsonValue) : Prisma.DbNull,
      basis: dto.kind === 'CUSTOM' ? 'MANUAL' : (dto.basis ?? 'MANUAL'),
      isPromotional: dto.isPromotional ?? false,
      audience: dto.audience as Prisma.InputJsonValue,
      sparePartId: dto.sparePartId ?? null,
      maintenanceTask: (dto.maintenanceTask ?? null) as MaintenanceTask | null,
      onlyWhenDue: dto.onlyWhenDue ?? false,
      scheduledFor: dto.scheduledFor ?? null,
      repeatEveryDays: dto.repeatEveryDays ?? null,
      repeatUntil: dto.repeatUntil ?? null,
    };
  }

  async create(dto: CampaignDto, actor: AuthContext, meta: RequestMeta) {
    await this.check(this.prisma, dto);
    const id = await this.prisma.$transaction(async (tx) => {
      const c = await tx.notificationCampaign.create({ data: { ...this.data(dto), createdById: actor.userId } });
      await this.audit.record(tx, { actor, meta, action: 'messaging.campaign_create', entityType: 'notification_campaign', entityId: c.id, after: { kind: c.kind, category: c.category, title: c.title } });
      return c.id;
    });
    return this.detail(id);
  }

  /**
   * Edits a campaign that has not gone out yet (a draft, one waiting for approval, or a scheduled one, including the future
   * runs of a recurring one). Changing an approved recommendation sends it back for approval: what was approved is not
   * what would be sent any more.
   */
  async update(id: string, dto: CampaignDto, actor: AuthContext, meta: RequestMeta) {
    const before = await this.must(id);
    if (!['DRAFT', 'PENDING_APPROVAL', 'SCHEDULED'].includes(before.status)) throw new ConflictException({ code: 'CAMPAIGN_LOCKED', message: 'A message that has been sent or cancelled cannot be changed.' });
    if (dto.kind !== before.kind) throw new UnprocessableEntityException({ code: 'CAMPAIGN_KIND_FIXED', message: 'A custom message cannot become a recommendation, or the reverse. Create a new one.' });
    await this.check(this.prisma, dto);
    await this.prisma.$transaction(async (tx) => {
      const data = this.data(dto);
      const reapprove = before.kind === 'RECOMMENDATION' && before.status === 'SCHEDULED';
      const status = reapprove ? 'PENDING_APPROVAL' : before.status;
      await tx.notificationCampaign.update({
        where: { id },
        data: {
          ...data,
          updatedById: actor.userId,
          status,
          ...(reapprove ? { approvedById: null, approvedAt: null, nextRunAt: null } : {}),
          ...(status === 'SCHEDULED' ? { nextRunAt: before.runCount > 0 && !dto.scheduledFor ? before.nextRunAt : (dto.scheduledFor ?? new Date()) } : {}),
        },
      });
      await this.audit.record(tx, { actor, meta, action: 'messaging.campaign_update', entityType: 'notification_campaign', entityId: id, before: { status: before.status, title: before.title }, after: { status, title: data.title, reapprovalNeeded: reapprove } });
    });
    return this.detail(id);
  }

  async setImage(id: string, body: unknown, name: string | undefined, actor: AuthContext, meta: RequestMeta) {
    const c = await this.must(id);
    if (!['DRAFT', 'PENDING_APPROVAL', 'SCHEDULED'].includes(c.status)) throw new ConflictException({ code: 'CAMPAIGN_LOCKED', message: 'A message that has been sent or cancelled cannot be changed.' });
    await this.prisma.$transaction(async (tx) => {
      // Pictures in messages are public media: every customer who receives it can open it.
      const file = await this.files.saveImage(tx, actor, body, name, FileSensitivity.PUBLIC_MEDIA);
      const reapprove = c.kind === 'RECOMMENDATION' && c.status === 'SCHEDULED';
      await tx.notificationCampaign.update({ where: { id }, data: { imageFileId: file.id, updatedById: actor.userId, ...(reapprove ? { status: 'PENDING_APPROVAL', approvedById: null, approvedAt: null, nextRunAt: null } : {}) } });
      await this.audit.record(tx, { actor, meta, action: 'messaging.campaign_image', entityType: 'notification_campaign', entityId: id, after: { fileId: file.id } });
    });
    return this.detail(id);
  }

  async removeImage(id: string, actor: AuthContext, meta: RequestMeta) {
    const c = await this.must(id);
    if (!['DRAFT', 'PENDING_APPROVAL', 'SCHEDULED'].includes(c.status)) throw new ConflictException({ code: 'CAMPAIGN_LOCKED', message: 'A message that has been sent or cancelled cannot be changed.' });
    await this.prisma.$transaction(async (tx) => {
      await tx.notificationCampaign.update({ where: { id }, data: { imageFileId: null, updatedById: actor.userId } });
      await this.audit.record(tx, { actor, meta, action: 'messaging.campaign_image_remove', entityType: 'notification_campaign', entityId: id });
    });
    return this.detail(id);
  }

  // ----------------------------------------------------------------------------------------------------- workflow

  /**
   * Sends (or schedules) a campaign. A custom message is scheduled at once, and delivered now when it has no later time.
   * A recommendation goes to an admin who can approve it.
   */
  async submit(id: string, actor: AuthContext, meta: RequestMeta) {
    const c = await this.must(id);
    if (c.status !== 'DRAFT') throw new ConflictException({ code: 'CAMPAIGN_NOT_DRAFT', message: 'Only a draft can be sent.' });
    await this.check(this.prisma, c);
    if (c.kind === 'RECOMMENDATION') {
      await this.prisma.$transaction(async (tx) => {
        await tx.notificationCampaign.update({ where: { id }, data: { status: 'PENDING_APPROVAL', submittedAt: new Date(), updatedById: actor.userId } });
        await this.audit.record(tx, { actor, meta, action: 'messaging.campaign_submit', entityType: 'notification_campaign', entityId: id });
      });
      return this.detail(id);
    }
    await this.schedule(id, actor, meta, 'messaging.campaign_send');
    return this.detail(id);
  }

  async approve(id: string, actor: AuthContext, meta: RequestMeta) {
    if (!actor.permissions.has('notifications.approve') && actor.role !== 'SUPER_ADMIN') throw new ForbiddenException({ code: 'FORBIDDEN', message: 'You cannot approve recommendations.' });
    const c = await this.must(id);
    if (c.status !== 'PENDING_APPROVAL') throw new ConflictException({ code: 'CAMPAIGN_NOT_PENDING', message: 'Only a recommendation waiting for approval can be approved.' });
    await this.check(this.prisma, c);
    await this.schedule(id, actor, meta, 'messaging.campaign_approve', { approvedById: actor.userId, approvedAt: new Date() });
    return this.detail(id);
  }

  /** Sends a recommendation back to its author as a draft, with the reason in the audit trail. */
  async reject(id: string, reason: string, actor: AuthContext, meta: RequestMeta) {
    const c = await this.must(id);
    if (c.status !== 'PENDING_APPROVAL') throw new ConflictException({ code: 'CAMPAIGN_NOT_PENDING', message: 'Only a recommendation waiting for approval can be returned.' });
    await this.prisma.$transaction(async (tx) => {
      await tx.notificationCampaign.update({ where: { id }, data: { status: 'DRAFT', submittedAt: null, updatedById: actor.userId } });
      await this.audit.record(tx, { actor, meta, action: 'messaging.campaign_reject', entityType: 'notification_campaign', entityId: id, after: { reason } });
    });
    return this.detail(id);
  }

  async cancel(id: string, reason: string, actor: AuthContext, meta: RequestMeta) {
    const c = await this.must(id);
    if (!['DRAFT', 'PENDING_APPROVAL', 'SCHEDULED'].includes(c.status)) throw new ConflictException({ code: 'CAMPAIGN_NOT_CANCELLABLE', message: 'This message has already been sent or cancelled.' });
    await this.prisma.$transaction(async (tx) => {
      // Guarded by status so a run that has just started cannot be "cancelled" after the fact.
      const changed = await tx.notificationCampaign.updateMany({ where: { id, status: c.status }, data: { status: 'CANCELLED', nextRunAt: null, cancelledById: actor.userId, cancelledAt: new Date(), cancelReason: reason } });
      if (changed.count === 0) throw new ConflictException({ code: 'CAMPAIGN_CHANGED', message: 'This message changed while you were looking at it. Reload and try again.' });
      await this.audit.record(tx, { actor, meta, action: 'messaging.campaign_cancel', entityType: 'notification_campaign', entityId: id, before: { status: c.status }, after: { reason } });
    });
    return this.detail(id);
  }

  private async schedule(id: string, actor: AuthContext, meta: RequestMeta, action: string, extra: Prisma.NotificationCampaignUncheckedUpdateInput = {}) {
    const now = new Date();
    const c = await this.must(id);
    const at = c.scheduledFor && c.scheduledFor > now ? c.scheduledFor : now;
    await this.prisma.$transaction(async (tx) => {
      await tx.notificationCampaign.update({ where: { id }, data: { ...extra, status: 'SCHEDULED', nextRunAt: at, updatedById: actor.userId, submittedAt: c.submittedAt ?? now } });
      await this.audit.record(tx, { actor, meta, action, entityType: 'notification_campaign', entityId: id, after: { nextRunAt: at.toISOString() } });
    });
    if (at <= now) await this.runOne(id, now);
  }

  // ------------------------------------------------------------------------------------------------------ delivery

  /** Every scheduled campaign whose time has come. Called by the scheduler; safe to call from several places at once. */
  async runDue(now = new Date()): Promise<{ ran: number }> {
    const due = await this.prisma.notificationCampaign.findMany({ where: { status: 'SCHEDULED', nextRunAt: { lte: now } }, select: { id: true }, orderBy: { nextRunAt: 'asc' }, take: 20 });
    let ran = 0;
    for (const c of due) if (await this.runOne(c.id, now)) ran++;
    return { ran };
  }

  /**
   * One run of one campaign, in one transaction with the campaign row locked: two schedulers can never send the same run.
   * Returns false when there was nothing to do (already sent, cancelled, or not yet time).
   */
  async runOne(id: string, now = new Date()): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM notification_campaigns WHERE id = ${id}::uuid FOR UPDATE`;
      const c = await tx.notificationCampaign.findUniqueOrThrow({ where: { id } });
      if (c.status !== 'SCHEDULED' || !c.nextRunAt || c.nextRunAt > now) return false;
      const run = c.runCount + 1;
      const t: Targeting = { kind: c.kind, audience: c.audience as Audience, sparePartId: c.sparePartId, maintenanceTask: c.maintenanceTask, onlyWhenDue: c.onlyWhenDue, isPromotional: c.isPromotional, basis: c.basis };
      const list = await this.recipients(tx, t);
      const summary = { run, at: now.toISOString(), targeted: list.length, sent: 0, duplicates: 0, optedOut: 0, incompatible: 0, notDue: 0, tooMany: false };
      if (list.length > MAX_RECIPIENTS) {
        summary.tooMany = true;
      } else {
        const evaluated = await this.evaluate(tx, t, list);
        summary.optedOut = evaluated.filter((e) => e.outcome === 'OPTED_OUT').length;
        summary.incompatible = evaluated.filter((e) => e.outcome === 'INCOMPATIBLE').length;
        summary.notDue = evaluated.filter((e) => e.outcome === 'NOT_DUE').length;
        const rows = evaluated.filter((e) => e.outcome === 'SEND').map((e) => this.row(c, run, e));
        summary.sent = await this.notifications.createRich(tx, rows);
        summary.duplicates = rows.length - summary.sent;
      }
      const next = summary.tooMany ? null : nextRunAfter(now, c.repeatEveryDays, c.repeatUntil);
      await tx.notificationCampaign.update({
        where: { id },
        data: { runCount: run, lastSentAt: now, lastRunSummary: summary, nextRunAt: next, status: next ? 'SCHEDULED' : 'SENT' },
      });
      await this.audit.record(tx, { actor: 'SYSTEM', action: 'messaging.campaign_run', entityType: 'notification_campaign', entityId: id, after: summary });
      return true;
    }, TX);
  }

  private row(c: NotificationCampaign, run: number, e: Evaluated): Omit<Prisma.NotificationCreateManyInput, 'pushState'> {
    const tractor = e.tractor ? tractorName(e.tractor) : null;
    const personal = { customer: e.customerName, tractor, hours: e.tractor ? Number(e.tractor.engineHours) : null, due: e.reminder ? dueText(e.reminder) : null };
    const action = c.action as MessageActionName;
    // A button about one tractor needs a tractor: without one it opens the message itself.
    const kind = TRACTOR_ACTIONS.has(action) && !e.tractor ? 'VIEW_DETAILS' : action;
    const actionData = { ...((c.actionData ?? {}) as Record<string, unknown>), ...(e.tractor ? { tractorId: e.tractor.id } : {}), ...(c.maintenanceTask ? { task: c.maintenanceTask } : {}) };
    return {
      userId: e.userId,
      type: c.kind === 'CUSTOM' ? 'ADMIN_MESSAGE' : 'RECOMMENDATION',
      title: personalise(c.title, personal).slice(0, 140),
      body: personalise(c.body, personal).slice(0, 800),
      category: c.category,
      priority: c.priority,
      campaignId: c.id,
      tractorId: e.tractor?.id ?? null,
      basis: e.basis,
      dedupeKey: dedupeKey({ campaignId: c.id, run, kind: c.kind, tractorId: e.tractor?.id ?? null, task: c.maintenanceTask, dueKey: e.reminder ? dueKeyOf(e.reminder) : null }),
      data: {
        campaignId: c.id,
        ...(c.imageFileId ? { imageFileId: c.imageFileId } : {}),
        ...(kind !== 'NONE' ? { action: { kind, label: kind === action ? c.actionLabel : ACTION_DEFAULT_LABEL.VIEW_DETAILS, data: actionData } } : {}),
        ...(tractor ? { tractorName: tractor } : {}),
        ...(c.isPromotional ? { promotional: true } : {}),
      },
    };
  }

  // -------------------------------------------------------------------------------------------------------- views

  async list(q: CampaignQueryDto) {
    const where: Prisma.NotificationCampaignWhereInput = {
      ...(q.status ? { status: q.status as NotificationCampaign['status'] } : {}),
      ...(q.kind ? { kind: q.kind as NotificationCampaign['kind'] } : {}),
      ...(q.q ? { OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { body: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const page = q.page ?? 1;
    const [total, rows, counts] = await Promise.all([
      this.prisma.notificationCampaign.count({ where }),
      this.prisma.notificationCampaign.findMany({ where, orderBy: [{ updatedAt: 'desc' }], skip: (page - 1) * PAGE, take: PAGE, include: { createdBy: { select: { email: true } } } }),
      this.prisma.notificationCampaign.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    const stats = await this.stats(rows.map((r) => r.id));
    return {
      total,
      page,
      pageSize: PAGE,
      byStatus: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
      items: rows.map((c) => ({
        id: c.id,
        kind: c.kind,
        category: c.category,
        priority: c.priority,
        title: c.title,
        basis: c.basis,
        status: c.status,
        scheduledFor: c.scheduledFor?.toISOString() ?? null,
        nextRunAt: c.nextRunAt?.toISOString() ?? null,
        repeatEveryDays: c.repeatEveryDays,
        lastSentAt: c.lastSentAt?.toISOString() ?? null,
        createdBy: c.createdBy.email,
        updatedAt: c.updatedAt.toISOString(),
        stats: stats.get(c.id) ?? emptyStats(),
      })),
    };
  }

  /** Sent, delivered, read and pressed, per campaign; and how many of those who pressed "Book service" booked within 14 days. */
  async stats(ids: string[]): Promise<Map<string, Stats>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<{ campaign_id: string; sent: bigint; delivered: bigint; read: bigint; clicked: bigint; archived: bigint; booked: bigint; failed: bigint }[]>`
      SELECT n.campaign_id,
             count(*) AS sent,
             count(n.delivered_at) AS delivered,
             count(n.read_at) AS read,
             count(n.clicked_at) AS clicked,
             count(n.archived_at) AS archived,
             -- A push the push service refused, and the app has not fetched the message since.
             count(*) FILTER (WHERE n.push_state = 'FAILED' AND n.delivered_at IS NULL) AS failed,
             count(*) FILTER (WHERE n.click_action = 'BOOK_SERVICE' AND EXISTS (
               SELECT 1 FROM bookings b JOIN customers c ON c.id = b.customer_id
               WHERE c.user_id = n.user_id AND b.created_at >= n.clicked_at AND b.created_at < n.clicked_at + interval '14 days'
             )) AS booked
        FROM notifications n
       WHERE n.campaign_id = ANY(${ids}::uuid[])
       GROUP BY n.campaign_id`;
    return new Map(rows.map((r) => [r.campaign_id, { sent: Number(r.sent), delivered: Number(r.delivered), read: Number(r.read), clicked: Number(r.clicked), archived: Number(r.archived), booked: Number(r.booked), failed: Number(r.failed) }]));
  }

  async detail(id: string) {
    const c = await this.prisma.notificationCampaign.findUnique({
      where: { id },
      include: {
        createdBy: { select: { email: true } },
        updatedBy: { select: { email: true } },
        approvedBy: { select: { email: true } },
        cancelledBy: { select: { email: true } },
        sparePart: { select: { id: true, name: true, partNumber: true, filterEntry: { select: { verificationStatus: true } } } },
      },
    });
    if (!c) throw new NotFoundException({ code: 'CAMPAIGN_NOT_FOUND', message: 'That message was not found.' });
    const stats = (await this.stats([id])).get(id) ?? emptyStats();
    const aud = (c.audience ?? {}) as Audience;
    // Names for the chosen customers and tractors, so the editor can show who was picked.
    const [pickedCustomers, pickedTractors] = await Promise.all([
      aud.customerIds?.length ? this.prisma.customer.findMany({ where: { id: { in: aud.customerIds } }, select: { id: true, fullName: true, user: { select: { phone: true } } } }) : [],
      aud.tractorIds?.length ? this.prisma.tractor.findMany({ where: { id: { in: aud.tractorIds } }, select: tractorSelect }) : [],
    ]);
    return {
      id: c.id,
      audienceNames: {
        customers: pickedCustomers.map((x) => ({ id: x.id, name: x.fullName, phone: x.user.phone })),
        tractors: pickedTractors.map((t) => ({ id: t.id, name: tractorName(t), customer: t.customer.fullName, registration: t.registrationNumber })),
      },
      kind: c.kind,
      category: c.category,
      priority: c.priority,
      title: c.title,
      body: c.body,
      imageUrl: fileUrl(c.imageFileId),
      action: c.action,
      actionLabel: c.actionLabel,
      actionData: c.actionData,
      basis: c.basis,
      isPromotional: c.isPromotional,
      audience: c.audience,
      sparePart: c.sparePart ? { id: c.sparePart.id, name: c.sparePart.name, partNumber: c.sparePart.partNumber, verified: c.sparePart.filterEntry?.verificationStatus === 'VERIFIED' } : null,
      maintenanceTask: c.maintenanceTask,
      onlyWhenDue: c.onlyWhenDue,
      status: c.status,
      scheduledFor: c.scheduledFor?.toISOString() ?? null,
      repeatEveryDays: c.repeatEveryDays,
      repeatUntil: c.repeatUntil?.toISOString() ?? null,
      nextRunAt: c.nextRunAt?.toISOString() ?? null,
      runCount: c.runCount,
      lastSentAt: c.lastSentAt?.toISOString() ?? null,
      lastRunSummary: c.lastRunSummary,
      createdBy: c.createdBy.email,
      createdAt: c.createdAt.toISOString(),
      updatedBy: c.updatedBy?.email ?? null,
      submittedAt: c.submittedAt?.toISOString() ?? null,
      approvedBy: c.approvedBy?.email ?? null,
      approvedAt: c.approvedAt?.toISOString() ?? null,
      cancelledBy: c.cancelledBy?.email ?? null,
      cancelledAt: c.cancelledAt?.toISOString() ?? null,
      cancelReason: c.cancelReason,
      stats,
    };
  }

  /** Who received a campaign, and what each did with it. */
  async deliveries(id: string, page = 1, clickedOnly = false) {
    await this.must(id);
    const where: Prisma.NotificationWhereInput = { campaignId: id, ...(clickedOnly ? { clickedAt: { not: null } } : {}) };
    const [total, rows] = await Promise.all([
      this.prisma.notification.count({ where }),
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * PAGE,
        take: PAGE,
        include: { user: { select: { phone: true, customer: { select: { fullName: true } } } }, tractor: { select: tractorSelect } },
      }),
    ]);
    return {
      total,
      page,
      pageSize: PAGE,
      items: rows.map((n) => ({
        id: n.id,
        customer: n.user.customer?.fullName ?? '—',
        phone: n.user.phone,
        tractor: n.tractor ? tractorName(n.tractor) : null,
        title: n.title,
        basis: n.basis,
        sentAt: n.createdAt.toISOString(),
        deliveredAt: n.deliveredAt?.toISOString() ?? null,
        deliveredVia: n.deliveredVia ?? (n.deliveredAt ? 'app' : null),
        readAt: n.readAt?.toISOString() ?? null,
        clickedAt: n.clickedAt?.toISOString() ?? null,
        clickAction: n.clickAction,
        archivedAt: n.archivedAt?.toISOString() ?? null,
        pushState: n.pushState,
      })),
    };
  }
}

export interface Stats {
  sent: number;
  delivered: number;
  read: number;
  clicked: number;
  archived: number;
  booked: number;
  /** Push refused and not fetched by the app since. */
  failed: number;
}
const emptyStats = (): Stats => ({ sent: 0, delivered: 0, read: 0, clicked: 0, archived: 0, booked: 0, failed: 0 });
