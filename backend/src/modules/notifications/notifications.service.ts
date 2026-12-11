import { Injectable, NotFoundException } from '@nestjs/common';
import type { MessageCategory, Prisma } from '../../generated/prisma/client.js';
import { fileUrl } from '../tractors/tractors.service.js';
import { PrismaService, type DbClient } from '../../prisma/prisma.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { PushService } from './push.service.js';

export interface NewNotification {
  type: string;
  title: string;
  body: string;
  data?: Prisma.InputJsonValue;
}

export interface Preferences {
  /** Offers, service camps and other marketing. */
  promotional: boolean;
  /** Maintenance reminders and recommendations about the person's tractors. */
  maintenance: boolean;
}
export const DEFAULT_PREFERENCES: Preferences = { promotional: true, maintenance: true };

export interface DeviceInput {
  token: string;
  platform: 'ANDROID' | 'IOS' | 'WEB';
  appVersion?: string;
}

/**
 * In-app notifications. A row is written in the SAME transaction as the thing it announces (so there is never a
 * notification for something that rolled back), and the apps read them by polling. `deliveredVia` stays empty until
 * a push provider is wired in: that sender is the only part still missing, and it would read from this table.
 */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly push: PushService,
  ) {}

  /** PENDING when a push provider is configured (the scheduler then sends it), otherwise no push is owed. */
  private get pushState(): string | null {
    return this.push.enabled ? 'PENDING' : null;
  }

  create(db: DbClient, userId: string, n: NewNotification) {
    return db.notification.create({ data: { userId, type: n.type, title: n.title, body: n.body, data: n.data, pushState: this.pushState } });
  }

  /** Several people at once (an admin team, say), in the caller's transaction. */
  async createMany(db: DbClient, rows: (NewNotification & { userId: string })[]): Promise<void> {
    if (rows.length === 0) return;
    await db.notification.createMany({ data: rows.map((r) => ({ userId: r.userId, type: r.type, title: r.title, body: r.body, data: r.data, pushState: this.pushState })) });
  }

  /**
   * Recommendations and admin messages: each row carries its category, priority, basis, tractor and a dedupe key. A row
   * whose (person, key) already exists is skipped, which is what makes sending twice impossible. Returns how many were new.
   */
  async createRich(db: DbClient, rows: Omit<Prisma.NotificationCreateManyInput, 'pushState'>[]): Promise<number> {
    if (rows.length === 0) return 0;
    const result = await db.notification.createMany({ data: rows.map((r) => ({ ...r, pushState: this.pushState })), skipDuplicates: true });
    return result.count;
  }

  async preferencesOf(db: DbClient, userIds: string[]): Promise<Map<string, Preferences>> {
    const rows = userIds.length ? await db.notificationPreference.findMany({ where: { userId: { in: userIds } } }) : [];
    const map = new Map(rows.map((r) => [r.userId, { promotional: r.promotional, maintenance: r.maintenance }]));
    return new Map(userIds.map((id) => [id, map.get(id) ?? DEFAULT_PREFERENCES]));
  }

  async getPreferences(auth: AuthContext): Promise<Preferences> {
    return (await this.preferencesOf(this.prisma, [auth.userId])).get(auth.userId)!;
  }

  async setPreferences(auth: AuthContext, input: Partial<Preferences>): Promise<Preferences> {
    const row = await this.prisma.notificationPreference.upsert({
      where: { userId: auth.userId },
      create: { userId: auth.userId, ...DEFAULT_PREFERENCES, ...input },
      update: input,
    });
    return { promotional: row.promotional, maintenance: row.maintenance };
  }

  /**
   * The person's inbox, newest first. Messages that no longer apply (a reminder for a service since done) are left out
   * unless `includeArchived`. Listing a message counts as its delivery: the first time the app receives it is recorded.
   */
  async list(auth: AuthContext, options: { unreadOnly?: boolean; limit?: number; category?: MessageCategory; includeArchived?: boolean }) {
    const mine: Prisma.NotificationWhereInput = { userId: auth.userId, ...(options.includeArchived ? {} : { archivedAt: null }) };
    const rows = await this.prisma.notification.findMany({
      where: { ...mine, ...(options.unreadOnly ? { readAt: null } : {}), ...(options.category ? { category: options.category } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: Math.min(Math.max(options.limit ?? 30, 1), 100),
      include: { tractor: { select: { id: true, brandOther: true, modelOther: true, tractorModel: { select: { name: true, brand: { select: { name: true } } } } } } },
    });
    const [unread, byCategory] = await Promise.all([
      this.prisma.notification.count({ where: { userId: auth.userId, readAt: null, archivedAt: null } }),
      this.prisma.notification.groupBy({ by: ['category'], where: { userId: auth.userId, readAt: null, archivedAt: null }, _count: { _all: true } }),
    ]);
    const fresh = rows.filter((n) => n.deliveredAt === null).map((n) => n.id);
    if (fresh.length) await this.prisma.notification.updateMany({ where: { id: { in: fresh }, deliveredAt: null }, data: { deliveredAt: new Date() } });
    return {
      unreadCount: unread,
      unreadByCategory: Object.fromEntries(byCategory.map((c) => [c.category, c._count._all])),
      items: rows.map((n) => {
        const data = (n.data ?? {}) as Record<string, unknown>;
        const t = n.tractor;
        return {
          id: n.id,
          type: n.type,
          title: n.title,
          body: n.body,
          data: n.data,
          category: n.category,
          priority: n.priority,
          basis: n.basis,
          imageUrl: typeof data.imageFileId === 'string' ? fileUrl(data.imageFileId) : null,
          action: (data.action as { kind: string; label: string; data?: Record<string, unknown> } | undefined) ?? null,
          tractor: t ? { id: t.id, name: `${t.tractorModel?.brand.name ?? t.brandOther ?? ''} ${t.tractorModel?.name ?? t.modelOther ?? ''}`.trim() || 'Tractor' } : null,
          campaignId: n.campaignId,
          isRead: n.readAt !== null,
          isArchived: n.archivedAt !== null,
          clickedAt: n.clickedAt?.toISOString() ?? null,
          createdAt: n.createdAt.toISOString(),
        };
      }),
    };
  }

  /** The person pressed the message's button (Book service, View parts, ...). Also reads it. The first press is what counts. */
  async click(auth: AuthContext, id: string, action: string) {
    const n = await this.prisma.notification.findFirst({ where: { id, userId: auth.userId }, select: { id: true, clickedAt: true, readAt: true } });
    if (!n) throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'That notification was not found.' });
    const now = new Date();
    await this.prisma.notification.update({
      where: { id },
      data: { ...(n.clickedAt ? {} : { clickedAt: now, clickAction: action }), ...(n.readAt ? {} : { readAt: now }) },
    });
    return { id };
  }

  async markRead(auth: AuthContext, id: string) {
    const changed = await this.prisma.notification.updateMany({ where: { id, userId: auth.userId, readAt: null }, data: { readAt: new Date() } });
    if (changed.count === 0 && !(await this.prisma.notification.findFirst({ where: { id, userId: auth.userId }, select: { id: true } }))) {
      throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'That notification was not found.' });
    }
    return { id };
  }

  /**
   * Remembers a phone's push token for this person. A token belongs to one phone, so if someone else signs in on the same
   * phone it moves to them: the previous person stops receiving what is meant for the new one.
   */
  async registerDevice(auth: AuthContext, input: DeviceInput) {
    const now = new Date();
    const row = await this.prisma.deviceToken.upsert({
      where: { token: input.token },
      create: { userId: auth.userId, platform: input.platform, token: input.token, appVersion: input.appVersion },
      update: { userId: auth.userId, platform: input.platform, appVersion: input.appVersion ?? null, revokedAt: null, lastSeenAt: now },
    });
    return { id: row.id, platform: row.platform };
  }

  /** Sign-out: stop sending to this phone. Someone else's token, or an unknown one, is simply "nothing to do". */
  async revokeDevice(auth: AuthContext, token: string) {
    const changed = await this.prisma.deviceToken.updateMany({ where: { token, userId: auth.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    return { revoked: changed.count };
  }

  async markAllRead(auth: AuthContext) {
    const changed = await this.prisma.notification.updateMany({ where: { userId: auth.userId, readAt: null }, data: { readAt: new Date() } });
    return { marked: changed.count };
  }
}
