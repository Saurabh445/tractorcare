import { Controller, Get, type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { UserRole } from '../src/generated/prisma/client.js';
import { rateLimitState } from '../src/modules/auth/rate-limit.js';
import { PasswordService } from '../src/modules/auth/password.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  bearer,
  createAdmin,
  createAdminAndLogin,
  installSettings,
  loginAdmin,
  uniqueEmail,
  uniquePhone,
} from './support/auth-helpers.js';
import { createTestApp } from './support/test-app.js';

/** A route with no access rule at all: the guard must refuse it rather than leave it open. */
@Controller('e2e-unclassified')
class UnclassifiedController {
  @Get()
  get() {
    return { reachable: true };
  }
}

describe('admin sign-in and the access guard', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let removeSettings: () => Promise<void>;
  const http = () => request(app.getHttpServer());
  const login = (email: string, password: string) => http().post('/api/v1/auth/admin/login').send({ email, password });

  beforeAll(async () => {
    app = await createTestApp({ controllers: [UnclassifiedController] });
    prisma = app.get(PrismaService);
    removeSettings = await installSettings(prisma);
  });
  afterAll(async () => {
    await removeSettings();
    await app.close();
  });

  describe('POST /auth/admin/login', () => {
    it('signs in with email and password and returns the admin with their permissions', async () => {
      const admin = await createAdmin(app, { permissions: ['settings.read', 'audit.read'] });
      const res = await login(admin.email, admin.password).expect(200);
      expect(res.body.user).toMatchObject({
        id: admin.id,
        role: 'ADMIN',
        email: admin.email,
        phone: null,
        permissions: ['audit.read', 'settings.read'],
      });
      expect(res.body.tokens).toMatchObject({ tokenType: 'Bearer', expiresInSeconds: 900 });
    });

    it('gives a Super Admin every permission', async () => {
      const admin = await createAdmin(app, { role: 'SUPER_ADMIN' });
      const res = await login(admin.email, admin.password).expect(200);
      expect(res.body.user.role).toBe('SUPER_ADMIN');
      expect(res.body.user.permissions).toEqual(expect.arrayContaining(['settings.read', 'settings.write', 'audit.read']));
    });

    it('ignores the case of the email', async () => {
      const admin = await createAdmin(app, { permissions: [] });
      await login(admin.email.toUpperCase(), admin.password).expect(200);
    });

    it('answers a wrong password and an unknown email identically', async () => {
      const admin = await createAdmin(app, { permissions: [] });
      const wrong = await login(admin.email, 'not-the-password').expect(401);
      const unknown = await login(uniqueEmail('nobody'), 'not-the-password').expect(401);
      expect(wrong.body.code).toBe('INVALID_CREDENTIALS');
      expect(unknown.body.code).toBe('INVALID_CREDENTIALS');
      expect(wrong.body.detail).toBe(unknown.body.detail);
    });

    it('does not let a customer or mechanic sign in here, even with an email and a password set', async () => {
      const password = 'a-long-enough-password';
      const email = uniqueEmail('customer');
      await prisma.user.create({
        data: {
          role: UserRole.CUSTOMER,
          email,
          phone: uniquePhone(),
          passwordHash: await app.get(PasswordService).hash(password),
        },
      });
      await login(email, password).expect(401);
    });

    it('refuses a suspended admin, but only after the password was right', async () => {
      const admin = await createAdmin(app, { permissions: [], status: 'SUSPENDED' });
      const right = await login(admin.email, admin.password).expect(403);
      expect(right.body.code).toBe('ACCOUNT_SUSPENDED');
      await login(admin.email, 'wrong-password').expect(401); // does not reveal that the account exists or is suspended
    });

    it('refuses an admin whose account was deleted', async () => {
      const admin = await createAdmin(app, { permissions: [] });
      await prisma.user.update({ where: { id: admin.id }, data: { deletedAt: new Date() } });
      await login(admin.email, admin.password).expect(401);
    });

    it('validates its input', async () => {
      const bad = await http().post('/api/v1/auth/admin/login').send({ email: 'not-an-email', password: 'x' }).expect(400);
      expect(bad.body.errors[0].field).toBe('email');
      await http().post('/api/v1/auth/admin/login').send({ email: uniqueEmail(), password: 'x'.repeat(200) }).expect(400);
      await http().post('/api/v1/auth/admin/login').send({}).expect(400);
    });

    it('never puts the password hash in a response', async () => {
      const admin = await createAdmin(app, { permissions: [] });
      const res = await login(admin.email, admin.password).expect(200);
      expect(JSON.stringify(res.body)).not.toMatch(/scrypt|passwordHash|password_hash/);
    });

    it('writes an audit row for the sign-in, with the request id', async () => {
      const admin = await createAdmin(app, { permissions: [] });
      const res = await login(admin.email, admin.password).set('X-Request-Id', 'e2e-login-request-id').expect(200);
      expect(res.headers['x-request-id']).toBe('e2e-login-request-id');
      const rows = await prisma.auditLog.findMany({ where: { actorUserId: admin.id, action: 'auth.admin_login' } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ actorRole: 'ADMIN', entityType: 'user', entityId: admin.id, requestId: 'e2e-login-request-id' });
    });
  });

  describe('change password', () => {
    it('needs the current password, signs out other devices, and replaces the password', async () => {
      const admin = await createAdmin(app, { permissions: [] });
      const laptop = await loginAdmin(app, admin);
      const phone = await loginAdmin(app, admin);
      const newPassword = 'a-brand-new-password-1';

      const wrong = await http()
        .post('/api/v1/auth/change-password')
        .set(...bearer(laptop.accessToken))
        .send({ currentPassword: 'wrong', newPassword })
        .expect(400);
      expect(wrong.body.code).toBe('INVALID_CURRENT_PASSWORD');

      await http()
        .post('/api/v1/auth/change-password')
        .set(...bearer(laptop.accessToken))
        .send({ currentPassword: admin.password, newPassword })
        .expect(204);

      await http().get('/api/v1/auth/me').set(...bearer(laptop.accessToken)).expect(200); // this device stays signed in
      await http().get('/api/v1/auth/me').set(...bearer(phone.accessToken)).expect(401); // the other one does not
      await login(admin.email, admin.password).expect(401);
      await login(admin.email, newPassword).expect(200);
      expect(await prisma.auditLog.count({ where: { actorUserId: admin.id, action: 'auth.password_change' } })).toBe(1);
    });

    it('rejects a weak new password', async () => {
      const { tokens } = await createAdminAndLogin(app, { permissions: [] });
      const res = await http()
        .post('/api/v1/auth/change-password')
        .set(...bearer(tokens.accessToken))
        .send({ currentPassword: 'whatever', newPassword: 'short' })
        .expect(400);
      expect(res.body.errors[0].field).toBe('newPassword');
    });
  });

  describe('the access guard', () => {
    const rejects = (header: [string, string] | null) => {
      const req = http().get('/api/v1/auth/me');
      return (header ? req.set(...header) : req).expect(401);
    };

    it('refuses a request with no token, a malformed header, or a made-up token', async () => {
      for (const header of [
        null,
        ['Authorization', ''],
        ['Authorization', 'Bearer'],
        ['Authorization', 'Bearer not-a-jwt'],
        ['Authorization', 'Basic YWRtaW46YWRtaW4='],
        ['Authorization', 'Token abc'],
      ] as ([string, string] | null)[]) {
        const res = await rejects(header);
        expect(res.body.code).toBe('UNAUTHENTICATED');
        expect(res.headers['content-type']).toContain('application/problem+json');
      }
    });

    it('treats a refresh token as useless for calling the API', async () => {
      const { tokens } = await createAdminAndLogin(app, { permissions: [] });
      await rejects(bearer(tokens.refreshToken));
    });

    it('refuses an access token once its session is revoked, without waiting for expiry', async () => {
      const { admin, tokens } = await createAdminAndLogin(app, { permissions: [] });
      await http().get('/api/v1/auth/me').set(...bearer(tokens.accessToken)).expect(200);
      await prisma.authSession.updateMany({ where: { userId: admin.id }, data: { revokedAt: new Date() } });
      await rejects(bearer(tokens.accessToken));
    });

    it('refuses an access token whose session has expired', async () => {
      const { admin, tokens } = await createAdminAndLogin(app, { permissions: [] });
      await prisma.authSession.updateMany({ where: { userId: admin.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      await rejects(bearer(tokens.accessToken));
    });

    it('FAILS CLOSED: a route that declares no access rule is refused, even for a Super Admin', async () => {
      await http().get('/api/v1/e2e-unclassified').expect(401);
      const { tokens } = await createAdminAndLogin(app, { role: 'SUPER_ADMIN' });
      const res = await http().get('/api/v1/e2e-unclassified').set(...bearer(tokens.accessToken)).expect(403);
      expect(res.body.code).toBe('ENDPOINT_NOT_CLASSIFIED');
    });

    it('keeps the health probes public', async () => {
      await http().get('/health').expect(200);
      await http().get('/health/ready').expect(200);
    });
  });

  describe('rate limiting', () => {
    afterEach(() => {
      rateLimitState.disabled = true;
    });

    it('slows repeated attempts against one account without locking out other accounts', async () => {
      const target = await createAdmin(app, { permissions: [] });
      const other = await createAdmin(app, { permissions: [] });
      rateLimitState.disabled = false;

      const statuses: number[] = [];
      let last: request.Response | undefined;
      for (let i = 0; i < 12; i++) {
        last = await login(target.email, 'wrong-password');
        statuses.push(last.status);
      }
      expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
      expect(statuses.slice(10)).toEqual([429, 429]);
      expect(last!.headers['retry-after']).toBeDefined();
      expect(last!.body.code).toBe('TOO_MANY_REQUESTS');

      // The blocked account stays blocked even for the right password; a different account is unaffected.
      await login(target.email, target.password).expect(429);
      await login(other.email, other.password).expect(200);
    });

    it('does not count requests to ordinary endpoints against the strict login limit', async () => {
      const { tokens } = await createAdminAndLogin(app, { permissions: [] });
      rateLimitState.disabled = false;
      for (let i = 0; i < 15; i++) {
        await http().get('/api/v1/auth/me').set(...bearer(tokens.accessToken)).expect(200);
      }
    });
  });
});
