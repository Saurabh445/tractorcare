import { generateKeyPairSync } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { PushService, type FetchLike } from './push.service.js';

/** A fake Prisma holding a few notifications and device tokens in memory. */
function fakeDb() {
  const notifications = [
    { id: 'n1', userId: 'u1', type: 'ADMIN_MESSAGE', title: 'Camp', body: 'Sunday', category: 'SERVICE_CAMP', priority: 'HIGH', data: { bookingId: 'b1' }, pushState: 'PENDING' as string, deliveredVia: null as string | null, deliveredAt: null as Date | null },
    { id: 'n2', userId: 'u2', type: 'ADMIN_MESSAGE', title: 'Camp', body: 'Sunday', category: 'SERVICE_CAMP', priority: 'NORMAL', data: null, pushState: 'PENDING' as string, deliveredVia: null as string | null, deliveredAt: null as Date | null },
  ];
  const devices = [
    { id: 'd1', userId: 'u1', token: 'good-token-abcdefghijklmnop', revokedAt: null as Date | null, platform: 'ANDROID' },
    { id: 'd2', userId: 'u1', token: 'stale-token-abcdefghijklmnop', revokedAt: null as Date | null, platform: 'ANDROID' },
  ];
  const prisma = {
    notification: {
      findMany: async () => notifications.filter((n) => n.pushState === 'PENDING'),
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(notifications.find((n) => n.id === where.id)!, data),
    },
    deviceToken: {
      findMany: async ({ where }: { where: { userId: string } }) => devices.filter((d) => d.userId === where.userId && !d.revokedAt),
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(devices.find((d) => d.id === where.id)!, data),
    },
  };
  return { prisma: prisma as unknown as PrismaService, notifications, devices };
}

const config = (values: Record<string, string> = {}) => ({ get: (k: string) => values[k] }) as unknown as ConfigService;

describe('push sender', () => {
  it('is off without a key: nothing is picked or sent', async () => {
    const db = fakeDb();
    const push = new PushService(config(), db.prisma);
    expect(push.enabled).toBe(false);
    expect(await push.flush()).toEqual({ picked: 0, sent: 0, failed: 0, noDevice: 0 });
    expect(db.notifications.every((n) => n.pushState === 'PENDING')).toBe(true);
  });

  it('a key file that cannot be read leaves push off and the API running', () => {
    expect(new PushService(config({ FCM_SERVICE_ACCOUNT_FILE: 'does/not/exist.json' }), fakeDb().prisma).enabled).toBe(false);
  });

  it('signs in with the service account, sends to every phone, revokes a token Firebase says is gone, and records the outcome', async () => {
    const db = fakeDb();
    const push = new PushService(config(), db.prisma);
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    push.useAccountForTesting({ project_id: 'tractorcare-test', client_email: 'push@test.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() });
    const calls: { url: string; body: string; auth?: string }[] = [];
    const fetcher: FetchLike = async (url, init) => {
      calls.push({ url, body: init.body, auth: init.headers.authorization });
      if (url.includes('oauth2')) return { ok: true, status: 200, json: async () => ({ access_token: 'access-1', expires_in: 3600 }) };
      if (init.body.includes('stale-token')) return { ok: false, status: 404, json: async () => ({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }) };
      return { ok: true, status: 200, json: async () => ({ name: 'projects/x/messages/1' }) };
    };
    push.fetcher = fetcher;

    const result = await push.flush();
    expect(result).toEqual({ picked: 2, sent: 1, failed: 0, noDevice: 1 });

    const token = calls.filter((c) => c.url.includes('oauth2'));
    expect(token).toHaveLength(1); // one access token, reused for both sends
    expect(token[0]!.body).toContain('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer');

    const sends = calls.filter((c) => c.url === 'https://fcm.googleapis.com/v1/projects/tractorcare-test/messages:send');
    expect(sends).toHaveLength(2);
    expect(sends.every((s) => s.auth === 'Bearer access-1')).toBe(true);
    const message = JSON.parse(sends[0]!.body).message;
    expect(message.notification).toEqual({ title: 'Camp', body: 'Sunday' });
    expect(message.data).toEqual({ notificationId: 'n1', type: 'ADMIN_MESSAGE', category: 'SERVICE_CAMP', bookingId: 'b1' });
    expect(message.android.priority).toBe('high'); // HIGH priority

    expect(db.notifications[0]).toMatchObject({ pushState: 'SENT', deliveredVia: 'push' });
    expect(db.notifications[0]!.deliveredAt).toBeInstanceOf(Date);
    expect(db.notifications[1]!.pushState).toBe('NO_DEVICE'); // u2 has no phone signed in
    expect(db.devices.find((d) => d.id === 'd2')!.revokedAt).toBeInstanceOf(Date); // the gone token is not tried again
    expect(db.devices.find((d) => d.id === 'd1')!.revokedAt).toBeNull();
  });

  it('a refused send is FAILED, not SENT', async () => {
    const db = fakeDb();
    const push = new PushService(config(), db.prisma);
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    push.useAccountForTesting({ project_id: 'p', client_email: 'e@x', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() });
    push.fetcher = async (url) => (url.includes('oauth2') ? { ok: true, status: 200, json: async () => ({ access_token: 'a' }) } : { ok: false, status: 500, json: async () => ({}) });
    await push.flush();
    expect(db.notifications[0]!.pushState).toBe('FAILED');
    expect(db.notifications[0]!.deliveredAt).toBeNull();
  });
});
