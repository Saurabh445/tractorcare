import { randomBytes, randomInt } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { UserRole } from '../../src/generated/prisma/client.js';
import { PasswordService } from '../../src/modules/auth/password.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';

/**
 * Helpers for the HTTP e2e suites. The test database is shared and audit rows can never be deleted (so neither can
 * the users they point at), which means tests do NOT clean up after themselves: every account gets a unique phone,
 * email and role name instead, and tests only look at rows they created.
 */

export const DEV_CODE = process.env.DEV_OTP_CODE ?? '123456';

export const uniquePhone = (): string => `+91${randomInt(1_000_000_000, 9_999_999_999)}`;
export const uniqueEmail = (label = 'admin'): string => `${label}-${randomBytes(6).toString('hex')}@e2e.test`;
export const uniqueName = (label: string): string => `${label} ${randomBytes(4).toString('hex')}`;
export const bearer = (token: string): [string, string] => ['Authorization', `Bearer ${token}`];

/**
 * The settings the app reads. The seed suite expects an EMPTY platform_settings table, so a suite that needs them
 * installs only the ones that are missing and removes exactly those in `afterAll` (call the returned function).
 */
export async function installSettings(prisma: PrismaService, options: { dispatchMode?: 'manual' | 'automatic' } = {}): Promise<() => Promise<void>> {
  const wanted = [
    { key: 'brand.name', value: 'E2E Brand', description: 'e2e', isProvisional: true },
    { key: 'dispatch.offer_ttl_seconds', value: 120, description: 'e2e', isProvisional: true },
    { key: 'dispatch.max_offers', value: 3, description: 'e2e', isProvisional: true },
    // Production default is manual (an admin picks). The offer/accept tests opt in to automatic explicitly.
    { key: 'dispatch.mode', value: options.dispatchMode ?? 'manual', description: 'e2e', isProvisional: true },
    { key: 'business.utc_offset_minutes', value: 330, description: 'e2e', isProvisional: true },
    { key: 'legal.terms_version', value: 'e2e-terms-1', description: 'e2e', isProvisional: true },
    { key: 'legal.privacy_version', value: 'e2e-privacy-1', description: 'e2e', isProvisional: true },
  ];
  const present = new Set((await prisma.platformSetting.findMany({ select: { key: true } })).map((s) => s.key));
  const mine = wanted.filter((s) => !present.has(s.key));
  await prisma.platformSetting.createMany({ data: mine });
  return async () => {
    await prisma.platformSetting.deleteMany({ where: { key: { in: mine.map((s) => s.key) } } });
  };
}

export interface TestAdmin {
  id: string;
  email: string;
  password: string;
  roleId?: string;
}

/** Creates an admin directly in the database. `permissions` become one dedicated role; SUPER_ADMIN needs none. */
export async function createAdmin(
  app: INestApplication,
  options: { role?: 'ADMIN' | 'SUPER_ADMIN'; permissions?: string[]; status?: 'ACTIVE' | 'SUSPENDED' } = {},
): Promise<TestAdmin> {
  const prisma = app.get(PrismaService);
  const password = randomBytes(12).toString('hex');
  const email = uniqueEmail(options.role === 'SUPER_ADMIN' ? 'super' : 'admin');
  const passwordHash = await app.get(PasswordService).hash(password);

  let roleId: string | undefined;
  if (options.permissions) {
    const role = await prisma.adminRole.create({
      data: {
        name: uniqueName('e2e role'),
        adminRolePermissions: { create: options.permissions.map((permissionKey) => ({ permissionKey })) },
      },
    });
    roleId = role.id;
  }
  const user = await prisma.user.create({
    data: {
      role: options.role === 'SUPER_ADMIN' ? UserRole.SUPER_ADMIN : UserRole.ADMIN,
      email,
      passwordHash,
      status: options.status ?? 'ACTIVE',
      ...(roleId ? { userAdminRoles: { create: [{ roleId }] } } : {}),
    },
  });
  return { id: user.id, email, password, roleId };
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
}

export async function loginAdmin(app: INestApplication, admin: Pick<TestAdmin, 'email' | 'password'>): Promise<Tokens> {
  const res = await request(app.getHttpServer())
    .post('/api/v1/auth/admin/login')
    .send({ email: admin.email, password: admin.password })
    .expect(200);
  return res.body.tokens as Tokens;
}

export async function createAdminAndLogin(
  app: INestApplication,
  options: Parameters<typeof createAdmin>[1] = {},
): Promise<{ admin: TestAdmin; tokens: Tokens }> {
  const admin = await createAdmin(app, options);
  return { admin, tokens: await loginAdmin(app, admin) };
}

/** Signs a brand-new person up through the real OTP + register flow. */
export async function registerPerson(
  app: INestApplication,
  kind: 'customer' | 'mechanic',
  phone = uniquePhone(),
  fullName = 'Test Person',
): Promise<{ phone: string; tokens: Tokens; userId: string }> {
  const http = request(app.getHttpServer());
  await http.post('/api/v1/auth/otp/request').send({ phone }).expect(202);
  const verified = await http.post('/api/v1/auth/otp/verify').send({ phone, code: DEV_CODE, app: kind }).expect(200);
  expect(verified.body.status).toBe('REGISTRATION_REQUIRED');
  const registered = await http
    .post('/api/v1/auth/register')
    .send({ registrationToken: verified.body.registrationToken, fullName, acceptTerms: true })
    .expect(201);
  return { phone, tokens: registered.body.tokens as Tokens, userId: registered.body.user.id as string };
}
