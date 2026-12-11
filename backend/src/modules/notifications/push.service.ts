import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { importPKCS8, SignJWT } from 'jose';
import { PrismaService } from '../../prisma/prisma.service.js';
import { REPO_ROOT } from '../../config/env-file.js';

/** The fields of a Google service-account key file that sending needs. */
interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface PushResult {
  picked: number;
  sent: number;
  failed: number;
  noDevice: number;
}

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

/**
 * Sends push messages through Firebase Cloud Messaging (HTTP v1) for notifications that are owed one (`push_state =
 * PENDING`). It is OFF until `FCM_SERVICE_ACCOUNT_FILE` points at the owner's service-account key: then new notifications
 * are written as PENDING and `flush` (run by the messaging scheduler every few seconds) delivers them to the person's
 * signed-in phones. A phone token Firebase reports as gone is revoked. Nothing here ever logs a token or a key.
 */
@Injectable()
export class PushService {
  private readonly log = new Logger('Push');
  private account: ServiceAccount | null;
  private cached: { token: string; expires: number } | null = null;
  /** Replaced in tests. */
  fetcher: FetchLike = (url, init) => fetch(url, init) as unknown as ReturnType<FetchLike>;

  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    const file = config.get<string>('FCM_SERVICE_ACCOUNT_FILE');
    this.account = null;
    if (file) {
      try {
        const path = isAbsolute(file) ? file : resolve(REPO_ROOT, file);
        const parsed = JSON.parse(readFileSync(path, 'utf8')) as ServiceAccount;
        if (!parsed.project_id || !parsed.client_email || !parsed.private_key) throw new Error('the key file lacks project_id, client_email or private_key');
        this.account = parsed;
        this.log.log(`Push enabled for Firebase project ${parsed.project_id}.`);
      } catch (error) {
        // A broken key must not stop the API: notifications still reach the apps' inboxes.
        this.log.error(`FCM_SERVICE_ACCOUNT_FILE is set but cannot be used (${error instanceof Error ? error.message : 'unknown error'}); push stays off.`);
      }
    }
  }

  get enabled(): boolean {
    return this.account !== null;
  }

  /** For tests: switch push on with a fake account (the fetcher is faked too, so nothing leaves the machine). */
  useAccountForTesting(account: ServiceAccount | null): void {
    this.account = account;
    this.cached = null;
  }

  async flush(limit = 100): Promise<PushResult> {
    const result: PushResult = { picked: 0, sent: 0, failed: 0, noDevice: 0 };
    if (!this.account) return result;
    const rows = await this.prisma.notification.findMany({
      where: { pushState: 'PENDING' },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: { id: true, userId: true, type: true, title: true, body: true, category: true, priority: true, data: true },
    });
    result.picked = rows.length;
    for (const n of rows) {
      const devices = await this.prisma.deviceToken.findMany({ where: { userId: n.userId, revokedAt: null, platform: { in: ['ANDROID', 'IOS', 'WEB'] } }, select: { id: true, token: true } });
      if (devices.length === 0) {
        await this.prisma.notification.update({ where: { id: n.id }, data: { pushState: 'NO_DEVICE' } });
        result.noDevice++;
        continue;
      }
      let ok = false;
      for (const d of devices) {
        const outcome = await this.sendOne(d.token, n);
        if (outcome === 'sent') ok = true;
        if (outcome === 'gone') await this.prisma.deviceToken.update({ where: { id: d.id }, data: { revokedAt: new Date() } });
      }
      await this.prisma.notification.update({
        where: { id: n.id },
        data: ok ? { pushState: 'SENT', deliveredVia: 'push', deliveredAt: new Date() } : { pushState: 'FAILED' },
      });
      if (ok) result.sent++;
      else result.failed++;
    }
    return result;
  }

  private async sendOne(token: string, n: { id: string; type: string; title: string; body: string; category: string; priority: string; data: unknown }): Promise<'sent' | 'gone' | 'failed'> {
    try {
      const access = await this.accessToken();
      const data = (n.data ?? {}) as Record<string, unknown>;
      const res = await this.fetcher(`https://fcm.googleapis.com/v1/projects/${this.account!.project_id}/messages:send`, {
        method: 'POST',
        headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          message: {
            token,
            notification: { title: n.title, body: n.body },
            // Everything in `data` must be a string for FCM.
            data: { notificationId: n.id, type: n.type, category: n.category, ...(typeof data.bookingId === 'string' ? { bookingId: data.bookingId } : {}) },
            android: { priority: n.priority === 'HIGH' || n.priority === 'URGENT' ? 'high' : 'normal', notification: { channel_id: 'tractorcare' } },
          },
        }),
      });
      if (res.ok) return 'sent';
      const body = (await res.json().catch(() => null)) as { error?: { status?: string; details?: { errorCode?: string }[] } } | null;
      const code = body?.error?.details?.find((d) => d.errorCode)?.errorCode ?? body?.error?.status;
      if (res.status === 404 || code === 'UNREGISTERED' || code === 'INVALID_ARGUMENT') return 'gone';
      this.log.warn(`Push for notification ${n.id} failed with HTTP ${res.status}${code ? ` (${code})` : ''}.`);
      return 'failed';
    } catch (error) {
      this.log.warn(`Push for notification ${n.id} failed: ${error instanceof Error ? error.message : 'unknown error'}.`);
      return 'failed';
    }
  }

  /** An OAuth access token for the service account, reused until five minutes before it expires. */
  private async accessToken(): Promise<string> {
    if (this.cached && this.cached.expires > Date.now() + 300_000) return this.cached.token;
    const a = this.account!;
    const tokenUri = a.token_uri ?? 'https://oauth2.googleapis.com/token';
    const key = await importPKCS8(a.private_key, 'RS256');
    const assertion = await new SignJWT({ scope: SCOPE }).setProtectedHeader({ alg: 'RS256', typ: 'JWT' }).setIssuer(a.client_email).setSubject(a.client_email).setAudience(tokenUri).setIssuedAt().setExpirationTime('1h').sign(key);
    const res = await this.fetcher(tokenUri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
    });
    const json = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!res.ok || !json.access_token) throw new Error(`token request refused (HTTP ${res.status})`);
    this.cached = { token: json.access_token, expires: Date.now() + (json.expires_in ?? 3600) * 1000 };
    return json.access_token;
  }
}
