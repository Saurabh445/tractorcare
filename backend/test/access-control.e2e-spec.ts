import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PERMISSION_DEFINITIONS } from '../src/modules/users/permissions.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { bearer, createAdminAndLogin, installSettings, registerPerson } from './support/auth-helpers.js';
import { createTestApp } from './support/test-app.js';

/**
 * The permission matrix: who may call which admin endpoint. The point is the NEGATIVE cases. For every endpoint a
 * caller with the wrong role, or an admin without the right permission, must be refused.
 */

type Method = 'get' | 'post' | 'patch' | 'delete';
interface Endpoint {
  method: Method;
  path: string;
  body?: object;
  /** The literal `super` means Super Admin only; anything else is the permission key an ordinary admin needs. */
  needs: string;
}

const ZERO = '00000000-0000-4000-8000-000000000000';
const ALL_KEYS = PERMISSION_DEFINITIONS.map((p) => p.key);

const ENDPOINTS: Endpoint[] = [
  { method: 'get', path: '/api/v1/admin/permissions', needs: 'super' },
  { method: 'get', path: '/api/v1/admin/roles', needs: 'super' },
  { method: 'post', path: '/api/v1/admin/roles', body: { name: 'matrix', permissions: [] }, needs: 'super' },
  { method: 'patch', path: `/api/v1/admin/roles/${ZERO}`, body: { name: 'matrix' }, needs: 'super' },
  { method: 'delete', path: `/api/v1/admin/roles/${ZERO}`, needs: 'super' },
  { method: 'get', path: '/api/v1/admin/admins', needs: 'super' },
  { method: 'get', path: `/api/v1/admin/admins/${ZERO}`, needs: 'super' },
  {
    method: 'post',
    path: '/api/v1/admin/admins',
    body: { email: 'matrix@e2e.test', password: 'a-long-enough-password', roleIds: [] },
    needs: 'super',
  },
  { method: 'patch', path: `/api/v1/admin/admins/${ZERO}`, body: { status: 'ACTIVE' }, needs: 'super' },
  {
    method: 'post',
    path: `/api/v1/admin/admins/${ZERO}/reset-password`,
    body: { newPassword: 'a-long-enough-password' },
    needs: 'super',
  },
  { method: 'get', path: '/api/v1/admin/settings', needs: 'settings.read' },
  { method: 'patch', path: '/api/v1/admin/settings/brand.name', body: { value: 'Matrix' }, needs: 'settings.write' },
  { method: 'get', path: '/api/v1/admin/audit-logs', needs: 'audit.read' },
];

describe('access control matrix', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let removeSettings: () => Promise<void>;
  let tokens: Record<'anonymous' | 'customer' | 'mechanic' | 'noRoles' | 'unrelated' | 'everything' | 'super', string>;

  const call = (endpoint: Endpoint, token?: string) => {
    const req = request(app.getHttpServer())[endpoint.method](endpoint.path);
    if (token) req.set(...bearer(token));
    return endpoint.body ? req.send(endpoint.body) : req;
  };

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    removeSettings = await installSettings(prisma);
    tokens = {
      anonymous: '',
      customer: (await registerPerson(app, 'customer')).tokens.accessToken,
      mechanic: (await registerPerson(app, 'mechanic')).tokens.accessToken,
      noRoles: (await createAdminAndLogin(app, { permissions: [] })).tokens.accessToken,
      // holds a permission, but not one any of these endpoints needs
      unrelated: (await createAdminAndLogin(app, { permissions: ['nothing.matches'] })).tokens.accessToken,
      // holds EVERY permission: still not a Super Admin
      everything: (await createAdminAndLogin(app, { permissions: ALL_KEYS })).tokens.accessToken,
      super: (await createAdminAndLogin(app, { role: 'SUPER_ADMIN' })).tokens.accessToken,
    };
  });
  afterAll(async () => {
    await removeSettings();
    await app.close();
  });

  describe.each(ENDPOINTS)('$method $path (needs: $needs)', (endpoint) => {
    it('requires a login', async () => {
      await call(endpoint).expect(401);
    });

    it.each(['customer', 'mechanic'] as const)('refuses a %s', async (who) => {
      const res = await call(endpoint, tokens[who]).expect(403);
      expect(res.body.code).toBe('FORBIDDEN');
    });

    it('refuses an admin with no roles, and one whose permissions are for something else', async () => {
      await call(endpoint, tokens.noRoles).expect(403);
      await call(endpoint, tokens.unrelated).expect(403);
    });

    if (endpoint.needs === 'super') {
      it('refuses an ordinary admin, even one holding every permission', async () => {
        await call(endpoint, tokens.everything).expect(403);
      });
    } else {
      it('lets an admin who holds exactly that permission through the guard', async () => {
        const { tokens: held } = await createAdminAndLogin(app, { permissions: [endpoint.needs] });
        const res = await call(endpoint, held.accessToken);
        expect([401, 403]).not.toContain(res.status);
      });
    }

    it('lets a Super Admin through the guard', async () => {
      const res = await call(endpoint, tokens.super);
      expect([401, 403]).not.toContain(res.status);
    });
  });

  describe('changes take effect on the very next request (no waiting for the token to expire)', () => {
    const settings = ENDPOINTS.find((e) => e.path === '/api/v1/admin/settings')!;

    it('removing a permission from a role', async () => {
      const { admin, tokens: t } = await createAdminAndLogin(app, { permissions: ['settings.read'] });
      await call(settings, t.accessToken).expect(200);
      await prisma.adminRolePermission.deleteMany({ where: { roleId: admin.roleId } });
      await call(settings, t.accessToken).expect(403);
      await prisma.adminRolePermission.create({ data: { roleId: admin.roleId!, permissionKey: 'settings.read' } });
      await call(settings, t.accessToken).expect(200);
    });

    it('taking the role away from the admin', async () => {
      const { admin, tokens: t } = await createAdminAndLogin(app, { permissions: ['settings.read'] });
      await call(settings, t.accessToken).expect(200);
      await prisma.userAdminRole.deleteMany({ where: { userId: admin.id } });
      await call(settings, t.accessToken).expect(403);
    });

    it('suspending the admin', async () => {
      const { admin, tokens: t } = await createAdminAndLogin(app, { permissions: ['settings.read'] });
      await call(settings, t.accessToken).expect(200);
      await prisma.user.update({ where: { id: admin.id }, data: { status: 'SUSPENDED' } });
      const res = await call(settings, t.accessToken).expect(403);
      expect(res.body.code).toBe('ACCOUNT_SUSPENDED');
    });

    it('an unknown permission key in the database grants nothing', async () => {
      const { tokens: t } = await createAdminAndLogin(app, { permissions: ['settings.reed'] });
      await call(settings, t.accessToken).expect(403);
    });
  });

  describe('own-data endpoints', () => {
    it('/auth/me is open to every signed-in role but not to anonymous callers', async () => {
      for (const who of ['customer', 'mechanic', 'noRoles', 'super'] as const) {
        await request(app.getHttpServer()).get('/api/v1/auth/me').set(...bearer(tokens[who])).expect(200);
      }
      await request(app.getHttpServer()).get('/api/v1/auth/me').expect(401);
    });

    it('change-password is for admins only', async () => {
      const body = { currentPassword: 'whatever-it-is', newPassword: 'another-long-password' };
      await request(app.getHttpServer()).post('/api/v1/auth/change-password').set(...bearer(tokens.customer)).send(body).expect(403);
      await request(app.getHttpServer()).post('/api/v1/auth/change-password').set(...bearer(tokens.mechanic)).send(body).expect(403);
    });
  });

  describe('public endpoints', () => {
    it('are exactly the sign-in flow, the public config and the health probes', async () => {
      const http = () => request(app.getHttpServer());
      await http().get('/api/v1/public/config').expect(200);
      await http().get('/health').expect(200);
      // anything else without a token is refused
      for (const endpoint of ENDPOINTS) await call(endpoint).expect(401);
    });
  });
});
