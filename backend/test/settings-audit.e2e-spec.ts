import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { UserRole } from '../src/generated/prisma/client.js';
import type { AuditService } from '../src/modules/audit/audit.service.js';
import { SettingsService } from '../src/modules/platform-settings/settings.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { bearer, createAdminAndLogin, installSettings } from './support/auth-helpers.js';
import { createTestApp } from './support/test-app.js';

describe('platform settings and the audit log', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let removeSettings: () => Promise<void>;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    removeSettings = await installSettings(prisma);
  });
  afterAll(async () => {
    await removeSettings();
    await app.close();
  });

  const reader = () => createAdminAndLogin(app, { permissions: ['settings.read'] });
  const writer = () => createAdminAndLogin(app, { permissions: ['settings.read', 'settings.write', 'audit.read'] });
  const patch = (token: string, key: string, body: object) =>
    http().patch(`/api/v1/admin/settings/${key}`).set(...bearer(token)).send(body);

  describe('GET /admin/settings', () => {
    it('lists every setting with its type, limits, label and whether it is still a stand-in', async () => {
      const { tokens } = await reader();
      const res = await http().get('/api/v1/admin/settings').set(...bearer(tokens.accessToken)).expect(200);
      const byKey = Object.fromEntries((res.body as { key: string }[]).map((s) => [s.key, s]));

      expect(byKey['brand.name']).toMatchObject({
        value: 'E2E Brand',
        type: 'string',
        group: 'Brand',
        label: 'Product name',
        editable: true,
        isProvisional: true,
        minLength: 1,
        maxLength: 60,
      });
      expect(byKey['dispatch.offer_ttl_seconds']).toMatchObject({ value: 120, type: 'integer', min: 10, max: 3600 });
    });

    it('shows settings the registry does not know as read-only', async () => {
      const key = `zz.unlisted_${Date.now()}`;
      await prisma.platformSetting.create({ data: { key, value: 'x', description: 'e2e only' } });
      try {
        const { tokens } = await reader();
        const res = await http().get('/api/v1/admin/settings').set(...bearer(tokens.accessToken)).expect(200);
        expect((res.body as { key: string }[]).find((s) => s.key === key)).toMatchObject({ editable: false, type: null, group: 'Other' });
        const edit = await patch((await writer()).tokens.accessToken, key, { value: 'y' }).expect(404);
        expect(edit.body.code).toBe('SETTING_NOT_FOUND');
      } finally {
        await prisma.platformSetting.delete({ where: { key } });
      }
    });
  });

  describe('PATCH /admin/settings/:key', () => {
    it('saves the value, marks it as decided, records who changed it, and audits before and after', async () => {
      const { admin, tokens } = await writer();
      const res = await patch(tokens.accessToken, 'brand.name', { value: '  FarmFix  ' }).expect(200);
      expect(res.body).toMatchObject({ key: 'brand.name', value: 'FarmFix', isProvisional: false, updatedByEmail: admin.email });

      const row = await prisma.platformSetting.findUniqueOrThrow({ where: { key: 'brand.name' } });
      expect(row).toMatchObject({ value: 'FarmFix', isProvisional: false, updatedById: admin.id });

      const audit = await prisma.auditLog.findFirstOrThrow({ where: { actorUserId: admin.id, action: 'settings.update' } });
      expect(audit).toMatchObject({ entityType: 'platform_setting', entityId: row.id, actorRole: 'ADMIN' });
      expect(audit.beforeState).toMatchObject({ key: 'brand.name', value: 'E2E Brand', isProvisional: true });
      expect(audit.afterState).toMatchObject({ key: 'brand.name', value: 'FarmFix', isProvisional: false });
    });

    it('reaches the apps through the public config straight away', async () => {
      const { tokens } = await writer();
      await patch(tokens.accessToken, 'brand.name', { value: 'Visible To Apps' }).expect(200);
      expect((await http().get('/api/v1/public/config').expect(200)).body.brandName).toBe('Visible To Apps');
    });

    it('accepts a number for a numeric setting and refuses values out of range or of the wrong type', async () => {
      const { tokens } = await writer();
      const ok = await patch(tokens.accessToken, 'dispatch.offer_ttl_seconds', { value: 90 }).expect(200);
      expect(ok.body.value).toBe(90);

      for (const value of [9, 3601, 12.5, '90', true, null, [90]]) {
        const res = await patch(tokens.accessToken, 'dispatch.offer_ttl_seconds', { value }).expect(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
        expect(res.body.errors[0].field).toBe('value');
      }
      expect((await prisma.platformSetting.findUniqueOrThrow({ where: { key: 'dispatch.offer_ttl_seconds' } })).value).toBe(90);
    });

    it('refuses empty or over-long text and a missing value, and leaves the setting unchanged', async () => {
      const { tokens } = await writer();
      const before = await prisma.platformSetting.findUniqueOrThrow({ where: { key: 'legal.terms_version' } });
      for (const value of ['', '   ', 'x'.repeat(41), 7]) {
        await patch(tokens.accessToken, 'legal.terms_version', { value }).expect(400);
      }
      await patch(tokens.accessToken, 'legal.terms_version', {}).expect(400);
      await patch(tokens.accessToken, 'legal.terms_version', { value: 'v1', extra: 1 }).expect(400);
      const after = await prisma.platformSetting.findUniqueOrThrow({ where: { key: 'legal.terms_version' } });
      expect(after.value).toBe(before.value);
      expect(after.isProvisional).toBe(before.isProvisional);
    });

    it('returns 404 for a setting that does not exist', async () => {
      const { tokens } = await writer();
      const res = await patch(tokens.accessToken, 'no.such_setting', { value: 'x' }).expect(404);
      expect(res.body.code).toBe('SETTING_NOT_FOUND');
    });

    it('is refused for an admin who can only read settings, and writes nothing', async () => {
      const { admin, tokens } = await reader();
      await patch(tokens.accessToken, 'brand.name', { value: 'Hacked' }).expect(403);
      expect((await prisma.platformSetting.findUniqueOrThrow({ where: { key: 'brand.name' } })).value).not.toBe('Hacked');
      expect(await prisma.auditLog.count({ where: { actorUserId: admin.id, action: 'settings.update' } })).toBe(0);
    });

    it('changes the setting and writes its audit row in ONE transaction: if the audit write fails, the change is undone', async () => {
      const { admin } = await createAdminAndLogin(app, { permissions: ['settings.write'] });
      const before = await prisma.platformSetting.findUniqueOrThrow({ where: { key: 'brand.name' } });

      const failingAudit = { record: () => Promise.reject(new Error('audit store unavailable')) } as unknown as AuditService;
      const settings = new SettingsService(prisma, failingAudit, app.get(ConfigService));
      const actor = { userId: admin.id, role: UserRole.ADMIN };
      await expect(settings.update('brand.name', 'Should Not Stick', { ...actor, sessionId: 's', permissions: new Set() }, {})).rejects.toThrow(
        'audit store unavailable',
      );

      const after = await prisma.platformSetting.findUniqueOrThrow({ where: { key: 'brand.name' } });
      expect(after.value).toBe(before.value);
      expect(after.isProvisional).toBe(before.isProvisional);
      expect(after.updatedById).toBe(before.updatedById);
    });
  });

  describe('GET /admin/audit-logs', () => {
    /** Makes `n` audited changes as a fresh admin so the assertions only look at their own rows. */
    async function makeHistory(n: number) {
      const { admin, tokens } = await writer();
      for (let i = 0; i < n; i++) {
        await patch(tokens.accessToken, 'dispatch.offer_ttl_seconds', { value: 100 + i }).expect(200);
      }
      return { admin, tokens };
    }
    const list = (token: string, query: Record<string, string | number> = {}) =>
      http().get('/api/v1/admin/audit-logs').query(query).set(...bearer(token));

    it('shows the newest first, with the actor and the before/after values', async () => {
      const { admin, tokens } = await makeHistory(3);
      const res = await list(tokens.accessToken, { actorUserId: admin.id, action: 'settings.update' }).expect(200);
      expect(res.body.items.map((i: { after: { value: number } }) => i.after.value)).toEqual([102, 101, 100]);
      expect(res.body.items[0]).toMatchObject({
        action: 'settings.update',
        entityType: 'platform_setting',
        actorRole: 'ADMIN',
        actor: { id: admin.id, email: admin.email, role: 'ADMIN' },
      });
      expect(res.body.nextCursor).toBeNull();
    });

    it('pages through the history without repeating or skipping a row', async () => {
      const { admin, tokens } = await makeHistory(5);
      const seen: string[] = [];
      let cursor: string | undefined;
      const sizes: number[] = [];
      for (let guard = 0; guard < 10; guard++) {
        const res = await list(tokens.accessToken, { actorUserId: admin.id, action: 'settings.update', limit: 2, ...(cursor ? { cursor } : {}) }).expect(200);
        sizes.push(res.body.items.length);
        seen.push(...res.body.items.map((i: { id: string }) => i.id));
        cursor = res.body.nextCursor ?? undefined;
        if (!cursor) break;
      }
      expect(sizes).toEqual([2, 2, 1]);
      expect(new Set(seen).size).toBe(5);
      const all = await prisma.auditLog.findMany({ where: { actorUserId: admin.id, action: 'settings.update' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
      expect(seen).toEqual(all.map((r) => r.id));
    });

    it('filters by action, entity type and time window', async () => {
      const { admin, tokens } = await makeHistory(2);
      const only = (query: Record<string, string>) => list(tokens.accessToken, { actorUserId: admin.id, ...query }).expect(200);

      // This admin's history is: one sign-in (entity "user") plus the two setting changes.
      expect((await only({})).body.items).toHaveLength(3);
      expect((await only({ action: 'settings.update' })).body.items).toHaveLength(2);
      expect((await only({ action: 'role.create' })).body.items).toHaveLength(0);
      expect((await only({ entityType: 'platform_setting' })).body.items).toHaveLength(2);
      const user = (await only({ entityType: 'user' })).body.items;
      expect(user.map((i: { action: string }) => i.action)).toEqual(['auth.admin_login']);

      const future = new Date(Date.now() + 3_600_000).toISOString();
      const past = new Date(Date.now() - 3_600_000).toISOString();
      expect((await only({ from: future })).body.items).toHaveLength(0);
      expect((await only({ to: past })).body.items).toHaveLength(0);
      expect((await only({ from: past, to: future })).body.items).toHaveLength(3);
    });

    it('filters by the entity that was changed', async () => {
      const { admin, tokens } = await makeHistory(1);
      const setting = await prisma.platformSetting.findUniqueOrThrow({ where: { key: 'dispatch.offer_ttl_seconds' } });
      const res = await list(tokens.accessToken, { entityId: setting.id, actorUserId: admin.id }).expect(200);
      expect(res.body.items).toHaveLength(1);
    });

    it('rejects a bad cursor, a bad limit, bad dates, and unknown filters', async () => {
      const { tokens } = await writer();
      const invalid = await list(tokens.accessToken, { cursor: 'garbage' }).expect(400);
      expect(invalid.body.code).toBe('INVALID_CURSOR');
      await list(tokens.accessToken, { limit: 0 }).expect(400);
      await list(tokens.accessToken, { limit: 101 }).expect(400);
      await list(tokens.accessToken, { limit: 'many' }).expect(400);
      await list(tokens.accessToken, { from: 'yesterday' }).expect(400);
      await list(tokens.accessToken, { actorUserId: 'not-a-uuid' }).expect(400);
      await list(tokens.accessToken, { sort: 'asc' }).expect(400);
    });

    it('is refused without the audit.read permission', async () => {
      const { tokens } = await reader();
      await list(tokens.accessToken).expect(403);
    });
  });
});
