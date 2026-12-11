import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createAdmin, installSettings, uniquePhone } from './support/auth-helpers.js';

/**
 * AUTH_MODE=sms before any SMS vendor is integrated. This lives in its own file because the configuration is read
 * when the application module is first imported: the variable must be set BEFORE that import, which a dynamic import
 * inside `beforeAll` guarantees and a static one at the top of the file would not.
 */
describe('AUTH_MODE=sms without a provider', () => {
  const previous = process.env.AUTH_MODE;
  let app: INestApplication;
  let prisma: PrismaService;
  let removeSettings: () => Promise<void>;

  beforeAll(async () => {
    process.env.AUTH_MODE = 'sms';
    const { createTestApp } = await import('./support/test-app.js');
    app = await createTestApp();
    prisma = app.get(PrismaService);
    removeSettings = await installSettings(prisma);
  });
  afterAll(async () => {
    await removeSettings();
    await app.close();
    if (previous === undefined) delete process.env.AUTH_MODE;
    else process.env.AUTH_MODE = previous;
  });

  it('fails clearly instead of pretending a code was sent, and keeps no usable code behind', async () => {
    const phone = uniquePhone();
    const res = await request(app.getHttpServer()).post('/api/v1/auth/otp/request').send({ phone }).expect(503);
    expect(res.body.code).toBe('SMS_PROVIDER_NOT_CONFIGURED');
    expect(await prisma.otpChallenge.count({ where: { phone } })).toBe(0);
  });

  it('reports itself as a real (non-dev) mode, with no dev notice, to the apps', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/public/config').expect(200);
    expect(res.body).toMatchObject({ authMode: 'sms', devMode: false });
    expect(res.body.devNotice).toBeUndefined();
  });

  it('still lets admins sign in with their password', async () => {
    const admin = await createAdmin(app, { permissions: [] });
    await request(app.getHttpServer())
      .post('/api/v1/auth/admin/login')
      .send({ email: admin.email, password: admin.password })
      .expect(200);
  });
});
