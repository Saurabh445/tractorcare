import type { INestApplication } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { vi } from 'vitest';
import { SocialService, type SocialProfile } from '../src/modules/auth/social.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { DEV_CODE, installSettings, registerPerson, uniquePhone } from './support/auth-helpers.js';
import { createTestApp } from './support/test-app.js';

/**
 * Sign in with Google / Apple against the real app and test database. Only the provider's signature check is stubbed
 * (its correctness is covered by social.service.spec.ts); everything after it — linking, the phone confirmation,
 * the one-account-per-provider-account rule, the app check — runs for real.
 */
describe('sign in with Google / Apple', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let removeSettings: () => Promise<void>;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    removeSettings = await installSettings(prisma);
    const social = app.get(SocialService);
    // A "token" here is just the subject: the stub turns it into a checked profile.
    vi.spyOn(social, 'verifyIdToken').mockImplementation(async (provider, idToken): Promise<SocialProfile> => ({
      provider,
      subject: idToken,
      email: `${idToken}@example.com`,
      name: 'Social Person',
    }));
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await removeSettings();
    await app.close();
  });

  const newSubject = () => `sub-${randomBytes(8).toString('hex')}`;
  const social = (idToken: string, appKind = 'customer', provider = 'google') =>
    http().post('/api/v1/auth/social').send({ provider, idToken, app: appKind });
  const skipCooldown = (phone: string) =>
    prisma.otpChallenge.updateMany({ where: { phone }, data: { createdAt: new Date(Date.now() - 60_000) } });

  it('the public config says whether each provider is set up', async () => {
    const res = await http().get('/api/v1/public/config').expect(200);
    expect(res.body.socialSignIn).toEqual({ google: expect.any(Boolean), apple: expect.any(Boolean) });
  });

  it('a new Google account must confirm a phone once, registering a new person, and then signs straight in', async () => {
    const subject = newSubject();
    const first = await social(subject).expect(200);
    expect(first.body).toMatchObject({ status: 'PHONE_REQUIRED', name: 'Social Person', email: `${subject}@example.com` });
    expect(first.body.tokens).toBeUndefined();

    const phone = uniquePhone();
    await http().post('/api/v1/auth/otp/request').send({ phone }).expect(202);
    const verified = await http()
      .post('/api/v1/auth/otp/verify')
      .send({ phone, code: DEV_CODE, app: 'customer', socialLinkToken: first.body.socialLinkToken })
      .expect(200);
    expect(verified.body.status).toBe('REGISTRATION_REQUIRED');
    const registered = await http()
      .post('/api/v1/auth/register')
      .send({ registrationToken: verified.body.registrationToken, fullName: 'Social Person', acceptTerms: true, socialLinkToken: first.body.socialLinkToken })
      .expect(201);

    const again = await social(subject).expect(200);
    expect(again.body.status).toBe('AUTHENTICATED');
    expect(again.body.user).toMatchObject({ id: registered.body.user.id, phone, role: 'CUSTOMER' });
    const rows = await prisma.socialIdentity.findMany({ where: { subject } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ provider: 'GOOGLE', userId: registered.body.user.id });
  });

  it('an existing person links Apple by confirming their own number; nothing else about the account changes', async () => {
    const person = await registerPerson(app, 'mechanic');
    const subject = newSubject();
    const first = await social(subject, 'mechanic', 'apple').expect(200);
    await skipCooldown(person.phone);
    await http().post('/api/v1/auth/otp/request').send({ phone: person.phone }).expect(202);
    const verified = await http()
      .post('/api/v1/auth/otp/verify')
      .send({ phone: person.phone, code: DEV_CODE, app: 'mechanic', socialLinkToken: first.body.socialLinkToken })
      .expect(200);
    expect(verified.body.status).toBe('AUTHENTICATED');
    const again = await social(subject, 'mechanic', 'apple').expect(200);
    expect(again.body).toMatchObject({ status: 'AUTHENTICATED', user: { id: person.userId, role: 'MECHANIC' } });
  });

  it('a linked account cannot open the other app, and one Google account cannot be linked to two numbers', async () => {
    const person = await registerPerson(app, 'customer');
    const subject = newSubject();
    const link = (await social(subject).expect(200)).body.socialLinkToken;
    await skipCooldown(person.phone);
    await http().post('/api/v1/auth/otp/request').send({ phone: person.phone }).expect(202);
    await http().post('/api/v1/auth/otp/verify').send({ phone: person.phone, code: DEV_CODE, app: 'customer', socialLinkToken: link }).expect(200);

    const wrongApp = await social(subject, 'mechanic').expect(409);
    expect(wrongApp.body.code).toBe('PHONE_REGISTERED_AS_OTHER_APP');

    const other = await registerPerson(app, 'customer');
    await skipCooldown(other.phone);
    await http().post('/api/v1/auth/otp/request').send({ phone: other.phone }).expect(202);
    const taken = await http()
      .post('/api/v1/auth/otp/verify')
      .send({ phone: other.phone, code: DEV_CODE, app: 'customer', socialLinkToken: link })
      .expect(409);
    expect(taken.body.code).toBe('SOCIAL_ACCOUNT_IN_USE');
  });

  it('a link token for one app is refused by the other, and a made-up one is refused', async () => {
    const link = (await social(newSubject(), 'customer').expect(200)).body.socialLinkToken;
    const phone = uniquePhone();
    await http().post('/api/v1/auth/otp/request').send({ phone }).expect(202);
    const wrong = await http().post('/api/v1/auth/otp/verify').send({ phone, code: DEV_CODE, app: 'mechanic', socialLinkToken: link }).expect(401);
    expect(wrong.body.code).toBe('INVALID_SOCIAL_LINK');
    const fake = await http().post('/api/v1/auth/otp/verify').send({ phone, code: DEV_CODE, app: 'customer', socialLinkToken: 'not-a-token' }).expect(401);
    expect(fake.body.code).toBe('INVALID_SOCIAL_LINK');
  });

  it('the Android Apple callback hands the result back to the right app and refuses unknown apps', async () => {
    const res = await http().post('/api/v1/auth/social/apple/callback/mechanic').type('form').send({ code: 'c1', id_token: 't1' }).expect(307);
    expect(res.headers.location).toBe('intent://callback?code=c1&id_token=t1#Intent;package=app.tractorcare.mechanic_app;scheme=signinwithapple;end');
    await http().post('/api/v1/auth/social/apple/callback/other').type('form').send({ code: 'c1' }).expect(400);
  });
});
