import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { bearer, DEV_CODE, installSettings, registerPerson, uniquePhone } from './support/auth-helpers.js';
import { createTestApp } from './support/test-app.js';

/**
 * Customer and mechanic sign-in: one-time codes, registration, sessions. Runs against the real app and the test
 * database. Each test uses its own phone number, so tests never see each other's rows.
 */
describe('phone sign-in, registration and sessions', () => {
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

  /** Lets the next code request through the 30 s resend cooldown without waiting. */
  const skipCooldown = (phone: string) =>
    prisma.otpChallenge.updateMany({ where: { phone }, data: { createdAt: new Date(Date.now() - 60_000) } });

  const requestCode = (phone: string) => http().post('/api/v1/auth/otp/request').send({ phone });
  const verify = (phone: string, code: string, appKind = 'customer') =>
    http().post('/api/v1/auth/otp/verify').send({ phone, code, app: appKind });

  describe('GET /public/config', () => {
    it('needs no login and tells the apps the brand name and that dev mode is on', async () => {
      const res = await http().get('/api/v1/public/config').expect(200);
      expect(res.body).toMatchObject({ brandName: 'E2E Brand', authMode: 'dev', devMode: true });
      expect(res.body.devNotice).toMatch(/development mode/i);
    });
  });

  describe('POST /auth/otp/request', () => {
    it('accepts a phone and says how long the code lives; dev mode announces itself', async () => {
      const res = await requestCode(uniquePhone()).expect(202);
      expect(res.body).toMatchObject({ expiresInSeconds: 300, resendAfterSeconds: 30, devMode: true });
      expect(res.body.devNotice).toBeTruthy();
    });

    it('never returns the code itself', async () => {
      const res = await requestCode(uniquePhone()).expect(202);
      expect(JSON.stringify(res.body)).not.toContain(DEV_CODE);
    });

    it('stores only a hash of the code', async () => {
      const phone = uniquePhone();
      await requestCode(phone).expect(202);
      const row = await prisma.otpChallenge.findFirstOrThrow({ where: { phone } });
      expect(row.codeHash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.codeHash).not.toContain(DEV_CODE);
    });

    it.each(['', '9876543210', '+0123456789', '+91abc', '+1234567', '+12345678901234567', 'hello'])(
      'rejects %j as a phone number with a field error',
      async (phone) => {
        const res = await requestCode(phone).expect(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
        expect(res.body.errors[0].field).toBe('phone');
      },
    );

    it('tidies a phone typed with spaces and punctuation', async () => {
      const digits = String(1_000_000_000 + Math.floor(Math.random() * 8_000_000_000));
      const typed = ` +91 ${digits.slice(0, 5)}-${digits.slice(5)} `;
      await requestCode(typed).expect(202);
      expect(await prisma.otpChallenge.count({ where: { phone: `+91${digits}` } })).toBe(1);
    });

    it('makes the person wait before asking again, and says how long', async () => {
      const phone = uniquePhone();
      await requestCode(phone).expect(202);
      const res = await requestCode(phone).expect(429);
      expect(res.body.code).toBe('OTP_COOLDOWN');
      expect(res.body.retryAfterSeconds).toBeGreaterThan(0);
      expect(res.body.retryAfterSeconds).toBeLessThanOrEqual(30);
      expect(res.headers['retry-after']).toBe(String(res.body.retryAfterSeconds));
    });

    it('caps the number of codes per phone per hour', async () => {
      const phone = uniquePhone();
      const tenMinutesAgo = new Date(Date.now() - 600_000);
      await prisma.otpChallenge.createMany({
        data: Array.from({ length: 5 }, () => ({
          phone,
          codeHash: 'x',
          purpose: 'LOGIN' as const,
          expiresAt: tenMinutesAgo,
          createdAt: tenMinutesAgo,
        })),
      });
      const res = await requestCode(phone).expect(429);
      expect(res.body.code).toBe('OTP_HOURLY_LIMIT');
    });

    it('invalidates the previous code when a new one is requested', async () => {
      const phone = uniquePhone();
      await requestCode(phone).expect(202);
      await skipCooldown(phone);
      await requestCode(phone).expect(202);
      const rows = await prisma.otpChallenge.findMany({ where: { phone }, orderBy: { createdAt: 'asc' } });
      expect(rows).toHaveLength(2);
      expect(rows[0]!.consumedAt).not.toBeNull();
      expect(rows[1]!.consumedAt).toBeNull();
    });

    it('answers the same for a phone that already has an account (no account discovery)', async () => {
      const { phone } = await registerPerson(app, 'customer');
      await skipCooldown(phone);
      const known = await requestCode(phone).expect(202);
      const unknown = await requestCode(uniquePhone()).expect(202);
      expect(known.body).toEqual(unknown.body);
    });
  });

  describe('POST /auth/otp/verify', () => {
    it('answers REGISTRATION_REQUIRED for an unknown phone, creating no account yet', async () => {
      const phone = uniquePhone();
      await requestCode(phone);
      const res = await verify(phone, DEV_CODE).expect(200);
      expect(res.body.status).toBe('REGISTRATION_REQUIRED');
      expect(res.body.registrationToken).toEqual(expect.any(String));
      expect(res.body.registrationExpiresInSeconds).toBe(600);
      expect(res.body.tokens).toBeUndefined();
      expect(await prisma.user.count({ where: { phone } })).toBe(0);
    });

    it('rejects a wrong code, and counts the attempt', async () => {
      const phone = uniquePhone();
      await requestCode(phone);
      const res = await verify(phone, '000000').expect(401);
      expect(res.body.code).toBe('INVALID_OTP');
      expect((await prisma.otpChallenge.findFirstOrThrow({ where: { phone } })).attempts).toBe(1);
    });

    it('locks the code after five wrong guesses, even for the right code afterwards', async () => {
      const phone = uniquePhone();
      await requestCode(phone);
      for (let i = 0; i < 5; i++) await verify(phone, '000000').expect(401);
      const res = await verify(phone, DEV_CODE).expect(429);
      expect(res.body.code).toBe('OTP_ATTEMPTS_EXCEEDED');
    });

    it('counts guesses made in parallel, so a burst cannot beat the limit', async () => {
      const phone = uniquePhone();
      await requestCode(phone);
      const burst = await Promise.all(Array.from({ length: 12 }, () => verify(phone, '000000')));
      expect(burst.filter((r) => r.status === 401)).toHaveLength(5);
      expect(burst.filter((r) => r.status === 429)).toHaveLength(7);
    });

    it('works once: the same code cannot be used twice', async () => {
      const phone = uniquePhone();
      await requestCode(phone);
      await verify(phone, DEV_CODE).expect(200);
      const again = await verify(phone, DEV_CODE).expect(401);
      expect(again.body.code).toBe('INVALID_OTP');
    });

    it('lets exactly one of two simultaneous correct submissions through', async () => {
      const phone = uniquePhone();
      await requestCode(phone);
      const both = await Promise.all([verify(phone, DEV_CODE), verify(phone, DEV_CODE)]);
      expect(both.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 401]);
    });

    it('rejects an expired code with the same error as a wrong one', async () => {
      const phone = uniquePhone();
      await requestCode(phone);
      await prisma.otpChallenge.updateMany({ where: { phone }, data: { expiresAt: new Date(Date.now() - 1000) } });
      const res = await verify(phone, DEV_CODE).expect(401);
      expect(res.body.code).toBe('INVALID_OTP');
    });

    it('rejects a code that was never requested', async () => {
      await verify(uniquePhone(), DEV_CODE).expect(401);
    });

    it.each(['12345', '1234567', 'abcdef', ''])('rejects the malformed code %j before checking it', async (code) => {
      const res = await verify(uniquePhone(), code).expect(400);
      expect(res.body.errors[0].field).toBe('code');
    });

    it('rejects an unknown app', async () => {
      const res = await verify(uniquePhone(), DEV_CODE, 'admin').expect(400);
      expect(res.body.errors[0].field).toBe('app');
    });

    it('signs in an existing account and returns its profile', async () => {
      const { phone, userId } = await registerPerson(app, 'customer', undefined, 'Sunita Devi');
      await skipCooldown(phone);
      await requestCode(phone);
      const res = await verify(phone, DEV_CODE).expect(200);
      expect(res.body.status).toBe('AUTHENTICATED');
      expect(res.body.user).toMatchObject({
        id: userId,
        role: 'CUSTOMER',
        phone,
        fullName: 'Sunita Devi',
        permissions: [],
        mechanicApprovalStatus: null,
      });
      expect(res.body.tokens).toMatchObject({ tokenType: 'Bearer', expiresInSeconds: 900 });
    });

    it('refuses a phone registered in the other app, and says which', async () => {
      const { phone } = await registerPerson(app, 'customer');
      await skipCooldown(phone);
      await requestCode(phone);
      const res = await verify(phone, DEV_CODE, 'mechanic').expect(409);
      expect(res.body.code).toBe('PHONE_REGISTERED_AS_OTHER_APP');
    });

    it('refuses a suspended account', async () => {
      const { phone, userId } = await registerPerson(app, 'customer');
      await prisma.user.update({ where: { id: userId }, data: { status: 'SUSPENDED' } });
      await skipCooldown(phone);
      await requestCode(phone);
      const res = await verify(phone, DEV_CODE).expect(403);
      expect(res.body.code).toBe('ACCOUNT_SUSPENDED');
    });

    it('records the last login and that the phone was verified', async () => {
      const { phone, userId } = await registerPerson(app, 'customer');
      await skipCooldown(phone);
      await requestCode(phone);
      const before = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
      await verify(phone, DEV_CODE).expect(200);
      const after = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
      expect(after.phoneVerifiedAt).not.toBeNull();
      expect(after.lastLoginAt!.getTime()).toBeGreaterThanOrEqual(before.lastLoginAt!.getTime());
    });
  });

  describe('POST /auth/register', () => {
    async function verifiedToken(phone: string, appKind = 'customer'): Promise<string> {
      await requestCode(phone);
      const res = await verify(phone, DEV_CODE, appKind).expect(200);
      return res.body.registrationToken as string;
    }
    const register = (body: Record<string, unknown>) => http().post('/api/v1/auth/register').send(body);

    it('creates a customer with a profile and records both consents at the current versions', async () => {
      const phone = uniquePhone();
      const res = await register({
        registrationToken: await verifiedToken(phone),
        fullName: '  Ramesh Kumar  ',
        acceptTerms: true,
        deviceLabel: 'Pixel 8',
      }).expect(201);

      expect(res.body.user).toMatchObject({ role: 'CUSTOMER', phone, fullName: 'Ramesh Kumar', permissions: [] });
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: res.body.user.id },
        include: { customer: true, consents: true, authSessions: true },
      });
      expect(user.customer?.fullName).toBe('Ramesh Kumar');
      expect(user.phoneVerifiedAt).not.toBeNull();
      expect(user.consents.map((c) => `${c.kind}:${c.version}`).sort()).toEqual([
        'PRIVACY:e2e-privacy-1',
        'TERMS:e2e-terms-1',
      ]);
      expect(user.authSessions).toHaveLength(1);
      expect(user.authSessions[0]!.deviceLabel).toBe('Pixel 8');
    });

    it('creates a mechanic who starts PENDING approval', async () => {
      const phone = uniquePhone();
      const res = await register({
        registrationToken: await verifiedToken(phone, 'mechanic'),
        fullName: 'Mohan Lal',
        acceptTerms: true,
      }).expect(201);
      expect(res.body.user).toMatchObject({ role: 'MECHANIC', mechanicApprovalStatus: 'PENDING' });
      const mechanic = await prisma.mechanic.findFirstOrThrow({ where: { userId: res.body.user.id } });
      expect(mechanic.approvalStatus).toBe('PENDING');
      expect(mechanic.isAvailable).toBe(false);
    });

    it('returns working tokens', async () => {
      const { tokens } = await registerPerson(app, 'customer');
      const me = await http().get('/api/v1/auth/me').set(...bearer(tokens.accessToken)).expect(200);
      expect(me.body.role).toBe('CUSTOMER');
    });

    it('refuses without accepting the terms', async () => {
      const token = await verifiedToken(uniquePhone());
      const res = await register({ registrationToken: token, fullName: 'No Terms', acceptTerms: false }).expect(400);
      expect(res.body.errors[0].field).toBe('acceptTerms');
      const missing = await register({ registrationToken: token, fullName: 'No Terms' }).expect(400);
      expect(missing.body.errors.some((e: { field: string }) => e.field === 'acceptTerms')).toBe(true);
    });

    it('refuses a name that is too short or only spaces', async () => {
      const token = await verifiedToken(uniquePhone());
      for (const fullName of ['A', '   ']) {
        const res = await register({ registrationToken: token, fullName, acceptTerms: true }).expect(400);
        expect(res.body.errors[0].field).toBe('fullName');
      }
    });

    it('refuses an invented or expired registration token', async () => {
      for (const registrationToken of ['garbage', '', 'a.b.c']) {
        const res = await register({ registrationToken, fullName: 'Someone', acceptTerms: true });
        expect([400, 401]).toContain(res.status);
      }
      const forged = await register({ registrationToken: 'a.b.c', fullName: 'Someone', acceptTerms: true }).expect(401);
      expect(forged.body.code).toBe('INVALID_REGISTRATION_TOKEN');
    });

    it('cannot be used to grant oneself a role (unknown fields are rejected)', async () => {
      const token = await verifiedToken(uniquePhone());
      for (const extra of [{ role: 'SUPER_ADMIN' }, { phone: '+911111111111' }, { status: 'ACTIVE' }]) {
        const res = await register({ registrationToken: token, fullName: 'Sneaky', acceptTerms: true, ...extra }).expect(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
      }
    });

    it('does not accept an access token in place of a registration token', async () => {
      const { tokens } = await registerPerson(app, 'customer');
      await register({ registrationToken: tokens.accessToken, fullName: 'Someone', acceptTerms: true }).expect(401);
    });

    it('refuses to register the same phone twice, even with the same token', async () => {
      const token = await verifiedToken(uniquePhone());
      await register({ registrationToken: token, fullName: 'First Time', acceptTerms: true }).expect(201);
      const again = await register({ registrationToken: token, fullName: 'Second Time', acceptTerms: true }).expect(409);
      expect(again.body.code).toBe('ALREADY_REGISTERED');
    });

    it('lets exactly one of two simultaneous registrations win', async () => {
      const token = await verifiedToken(uniquePhone());
      const results = await Promise.all([
        register({ registrationToken: token, fullName: 'Racer One', acceptTerms: true }),
        register({ registrationToken: token, fullName: 'Racer Two', acceptTerms: true }),
      ]);
      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([201, 409]);
    });
  });

  describe('sessions', () => {
    const refresh = (refreshToken: string) => http().post('/api/v1/auth/refresh').send({ refreshToken });
    const me = (accessToken: string) => http().get('/api/v1/auth/me').set(...bearer(accessToken));

    it('rotates the refresh token: the old one stops working, the new one works', async () => {
      const { tokens } = await registerPerson(app, 'customer');
      const rotated = await refresh(tokens.refreshToken).expect(200);
      expect(rotated.body.refreshToken).not.toBe(tokens.refreshToken);
      expect(rotated.body.accessToken).toEqual(expect.any(String));

      const replay = await refresh(tokens.refreshToken).expect(401);
      expect(replay.body.code).toBe('INVALID_REFRESH_TOKEN');
      await refresh(rotated.body.refreshToken).expect(200);
    });

    it('keeps the same session across rotations, and the new access token works', async () => {
      const { tokens, userId } = await registerPerson(app, 'customer');
      const rotated = await refresh(tokens.refreshToken).expect(200);
      await me(rotated.body.accessToken).expect(200);
      expect(await prisma.authSession.count({ where: { userId } })).toBe(1);
    });

    it('lets exactly one of two simultaneous refreshes through', async () => {
      const { tokens } = await registerPerson(app, 'customer');
      const both = await Promise.all([refresh(tokens.refreshToken), refresh(tokens.refreshToken)]);
      expect(both.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 401]);
    });

    it('stores refresh tokens only as hashes', async () => {
      const { tokens, userId } = await registerPerson(app, 'customer');
      const session = await prisma.authSession.findFirstOrThrow({ where: { userId } });
      expect(session.refreshTokenHash).not.toBe(tokens.refreshToken);
      expect(session.refreshTokenHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('rejects an unknown, expired or revoked refresh token', async () => {
      await refresh('definitely-not-a-token').expect(401);

      const expired = await registerPerson(app, 'customer');
      await prisma.authSession.updateMany({ where: { userId: expired.userId }, data: { expiresAt: new Date(Date.now() - 1000) } });
      await refresh(expired.tokens.refreshToken).expect(401);

      const revoked = await registerPerson(app, 'customer');
      await prisma.authSession.updateMany({ where: { userId: revoked.userId }, data: { revokedAt: new Date() } });
      await refresh(revoked.tokens.refreshToken).expect(401);
    });

    it('logout ends that session at once: its access token and refresh token both stop working', async () => {
      const { tokens } = await registerPerson(app, 'customer');
      await me(tokens.accessToken).expect(200);
      await http().post('/api/v1/auth/logout').set(...bearer(tokens.accessToken)).expect(204);
      await me(tokens.accessToken).expect(401);
      await refresh(tokens.refreshToken).expect(401);
    });

    it('logout-all ends every device, while another person is unaffected', async () => {
      const first = await registerPerson(app, 'customer');
      const other = await registerPerson(app, 'customer');
      await skipCooldown(first.phone);
      await requestCode(first.phone);
      const second = (await verify(first.phone, DEV_CODE).expect(200)).body.tokens;

      await http().post('/api/v1/auth/logout-all').set(...bearer(first.tokens.accessToken)).expect(204);
      await me(first.tokens.accessToken).expect(401);
      await me(second.accessToken).expect(401);
      await me(other.tokens.accessToken).expect(200);
    });

    it('a suspended account is locked out immediately, with the access token it already holds', async () => {
      const { tokens, userId } = await registerPerson(app, 'customer');
      await me(tokens.accessToken).expect(200);
      await prisma.user.update({ where: { id: userId }, data: { status: 'SUSPENDED' } });
      const blocked = await me(tokens.accessToken).expect(403);
      expect(blocked.body.code).toBe('ACCOUNT_SUSPENDED');
      const refreshed = await refresh(tokens.refreshToken).expect(403);
      expect(refreshed.body.code).toBe('ACCOUNT_SUSPENDED');
    });

    it('a deleted account is treated as signed out', async () => {
      const { tokens, userId } = await registerPerson(app, 'customer');
      await prisma.user.update({ where: { id: userId }, data: { deletedAt: new Date() } });
      await me(tokens.accessToken).expect(401);
      await refresh(tokens.refreshToken).expect(401);
    });

    it('GET /auth/me describes the caller and never leaks secrets', async () => {
      const { tokens, phone } = await registerPerson(app, 'mechanic', undefined, 'Mohan Lal');
      const res = await me(tokens.accessToken).expect(200);
      expect(res.body).toMatchObject({ role: 'MECHANIC', phone, fullName: 'Mohan Lal', mechanicApprovalStatus: 'PENDING' });
      expect(JSON.stringify(res.body).toLowerCase()).not.toMatch(/password|hash|secret/);
    });
  });
});
