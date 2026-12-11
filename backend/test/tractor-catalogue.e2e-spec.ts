import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createAdminAndLogin, installSettings } from './support/auth-helpers.js';
import { as, bookingBody, createCustomer, createMechanic, createWorld, northBy, randomPoint, type Api } from './support/domain-helpers.js';
import { createTestApp } from './support/test-app.js';

let app: INestApplication;
let prisma: PrismaService;
let restoreSettings: () => Promise<void>;
let admin: Api;
let adminToken: string;

beforeAll(async () => {
  app = await createTestApp();
  prisma = app.get(PrismaService);
  restoreSettings = await installSettings(prisma);
  const login = await createAdminAndLogin(app, { role: 'SUPER_ADMIN' });
  adminToken = login.tokens.accessToken;
  admin = as(app, adminToken);
});
afterAll(async () => {
  await restoreSettings();
  await app.close();
});

const tag = () => randomBytes(3).toString('hex');
const dataset = (brand: string) => ({
  version: 1,
  source: 'E2E sample, not real data',
  brands: [
    {
      name: brand,
      models: [
        {
          name: 'Alpha 45',
          horsepower: 45,
          category: 'Utility',
          variants: [
            { name: '2WD', driveType: '2WD', yearFrom: 2022, spec: { engineType: 'Diesel', cylinders: 3, engineHp: 45, forwardGears: 8, reverseGears: 2, brakes: 'Oil immersed', batteryVoltage: 12, batteryCapacityAh: 75 } },
            { name: '4WD', driveType: '4WD', yearFrom: 2023, spec: { engineType: 'Diesel', cylinders: 3, engineHp: 45, forwardGears: 12 } },
          ],
        },
        { name: 'Beta 30', horsepower: 30 },
      ],
    },
  ],
});

async function imported() {
  const brand = `E2E Brand ${tag()}`;
  const res = await admin.post('/admin/tractors/import', dataset(brand)).expect(200);
  const tree = (await admin.get('/admin/tractors/tree').expect(200)).body as { name: string; models: { id: string; name: string; variants: { id: string; name: string; hasSpec: boolean; isVerified: boolean }[] }[] }[];
  const b = tree.find((x) => x.name === brand)!;
  return { brand, report: res.body, tree: b };
}

describe('importing a dataset', () => {
  it('reports a dry run without saving anything', async () => {
    const brand = `E2E Brand ${tag()}`;
    const res = await admin.post('/admin/tractors/import?dryRun=true', dataset(brand)).expect(200);
    expect(res.body).toMatchObject({ dryRun: true, brandsCreated: 1, modelsCreated: 2, variantsCreated: 3, specsCreated: 2 });
    expect(await prisma.tractorBrand.count({ where: { name: brand } })).toBe(0);
  });

  it('creates brand, models, variants and unverified specs, and gives a model with no variants a Standard one', async () => {
    const { report, tree } = await imported();
    expect(report).toMatchObject({ dryRun: false, brandsCreated: 1, modelsCreated: 2, variantsCreated: 3, specsCreated: 2 });
    const alpha = tree.models.find((m) => m.name === 'Alpha 45')!;
    expect(alpha.variants.map((v) => v.name).sort()).toEqual(['2WD', '4WD']);
    expect(alpha.variants.every((v) => v.hasSpec && !v.isVerified)).toBe(true);
    const beta = tree.models.find((m) => m.name === 'Beta 30')!;
    expect(beta.variants).toMatchObject([{ name: 'Standard', hasSpec: false }]);
    const audit = await prisma.auditLog.findFirst({ where: { action: 'catalogue.tractor_import' }, orderBy: { createdAt: 'desc' } });
    expect(audit?.afterState).toMatchObject({ source: 'E2E sample, not real data' });
  });

  it('adds only what is missing on a second run and never touches a verified specification', async () => {
    const { brand, tree } = await imported();
    const variant = tree.models.find((m) => m.name === 'Alpha 45')!.variants.find((v) => v.name === '2WD')!;
    await admin.put(`/admin/tractors/variants/${variant.id}/spec`, { engineHp: 46.5, isVerified: true, sourceUrl: 'https://example.org/specs/alpha-45' }).expect(200);

    const again = await admin.post('/admin/tractors/import', dataset(brand)).expect(200);
    expect(again.body).toMatchObject({ brandsCreated: 0, modelsCreated: 0, variantsCreated: 0, specsCreated: 0, specsKeptVerified: 1, specsAlreadyPresent: 1 });

    const refreshed = await admin.post('/admin/tractors/import?mode=refreshUnverified', dataset(brand)).expect(200);
    expect(refreshed.body).toMatchObject({ specsKeptVerified: 1, specsRefreshed: 1 });
    const spec = (await admin.get(`/admin/tractors/variants/${variant.id}`).expect(200)).body.spec;
    expect(spec).toMatchObject({ engineHp: 46.5, isVerified: true });
  });

  it('lists every problem in a bad file instead of stopping at the first, and saves nothing', async () => {
    const bad = { version: 1, source: '', brands: [{ name: `E2E Bad ${tag()}`, models: [{ name: 'X', horsepower: 900, variants: [{ name: 'V', yearFrom: 2024, yearTo: 2020, spec: { engineHp: 'lots', bogusField: 1 } }] }] }] };
    const res = await admin.post('/admin/tractors/import', bad).expect(422);
    expect(res.body.code).toBe('DATASET_INVALID');
    const fields = (res.body.errors as { field: string }[]).map((e) => e.field);
    expect(fields).toEqual(expect.arrayContaining(['source', 'brands[0].models[0].horsepower', 'brands[0].models[0].variants[0].yearTo', 'brands[0].models[0].variants[0].spec.engineHp', 'brands[0].models[0].variants[0].spec.bogusField']));
    expect(await prisma.tractorBrand.count({ where: { name: bad.brands[0]!.name } })).toBe(0);
  });

  it('is for admins who may write the catalogue', async () => {
    const world = await createWorld(prisma);
    const customer = await createCustomer(app, prisma, world);
    await customer.api.post('/admin/tractors/import', dataset(`E2E ${tag()}`)).expect(403);
    const reader = as(app, (await createAdminAndLogin(app, { permissions: ['catalogue.read'] })).tokens.accessToken);
    await reader.get('/admin/tractors/tree').expect(200);
    await reader.post('/admin/tractors/import', dataset(`E2E ${tag()}`)).expect(403);
  });
});

describe('importing verified entries', () => {
  const verifiedDataset = (brand: string, variant: Record<string, unknown>) => ({
    version: 1,
    source: "Manufacturer's official website (E2E sample, not real data)",
    brands: [{ name: brand, models: [{ name: 'Alpha 45', horsepower: 45, variants: [{ name: '2WD', driveType: '2WD', ...variant }] }] }],
  });
  const page = 'https://example.org/specs/alpha-45-2wd';

  it('replaces an earlier unverified guess with only what the page states, and records the link and the day it was read', async () => {
    const { brand, tree } = await imported(); // Alpha 45 2WD starts with an UNVERIFIED guess: 3 cylinders, 45 hp, brakes, battery
    const id = tree.models.find((m) => m.name === 'Alpha 45')!.variants.find((v) => v.name === '2WD')!.id;

    const res = await admin.post('/admin/tractors/import', verifiedDataset(brand, { verified: true, sourceUrl: page, checkedOn: '2026-12-09', spec: { engineType: 'Diesel', forwardGears: 8, reverseGears: 2, notes: 'The page gives a power range, not one figure.' } })).expect(200);
    expect(res.body).toMatchObject({ specsVerified: 1, specsCreated: 0, specsKeptVerified: 0 });

    const spec = (await admin.get(`/admin/tractors/variants/${id}`).expect(200)).body.spec;
    expect(spec).toMatchObject({ isVerified: true, sourceUrl: page, engineType: 'Diesel', forwardGears: 8, reverseGears: 2, notes: 'The page gives a power range, not one figure.' });
    expect(spec.verifiedAt).toBe('2026-12-09T00:00:00.000Z');
    // the guessed figures the page does not state are gone, not carried over
    expect(spec).toMatchObject({ cylinders: null, engineHp: null, brakes: null, batteryVoltage: null });
    expect(spec.source).toMatch(/official website/);

    // running it again is harmless
    const again = await admin.post('/admin/tractors/import', verifiedDataset(brand, { verified: true, sourceUrl: page, checkedOn: '2026-12-09', spec: { engineType: 'Diesel', forwardGears: 8, reverseGears: 2 } })).expect(200);
    expect(again.body).toMatchObject({ specsVerified: 1, specsKeptVerified: 0 });

    // but a specification someone verified against a DIFFERENT page is left alone
    const other = await admin.post('/admin/tractors/import', verifiedDataset(brand, { verified: true, sourceUrl: 'https://example.org/another-page', checkedOn: '2026-12-09', spec: { engineType: 'Petrol' } })).expect(200);
    expect(other.body).toMatchObject({ specsVerified: 0, specsKeptVerified: 1 });
    expect((await admin.get(`/admin/tractors/variants/${id}`).expect(200)).body.spec).toMatchObject({ engineType: 'Diesel', sourceUrl: page });
  });

  it('refuses a verified entry that has no link, no date, a future date, an http link or no figures, and saves nothing', async () => {
    const brand = `E2E Brand ${tag()}`;
    const bad = async (variant: Record<string, unknown>, field: string) => {
      const res = await admin.post('/admin/tractors/import', verifiedDataset(brand, variant)).expect(422);
      expect((res.body.errors as { field: string }[]).map((e) => e.field), JSON.stringify(variant)).toContain(`brands[0].models[0].variants[0].${field}`);
    };
    await bad({ verified: true, checkedOn: '2026-12-09', spec: { engineType: 'Diesel' } }, 'sourceUrl');
    await bad({ verified: true, sourceUrl: page, spec: { engineType: 'Diesel' } }, 'checkedOn');
    await bad({ verified: true, sourceUrl: page, checkedOn: '2999-01-01', spec: { engineType: 'Diesel' } }, 'checkedOn');
    await bad({ verified: true, sourceUrl: page, checkedOn: '2026-02-31', spec: { engineType: 'Diesel' } }, 'checkedOn');
    await bad({ verified: true, sourceUrl: 'http://example.org/insecure', checkedOn: '2026-12-09', spec: { engineType: 'Diesel' } }, 'sourceUrl');
    await bad({ verified: true, sourceUrl: page, checkedOn: '2026-12-09' }, 'spec');
    expect(await prisma.tractorBrand.count({ where: { name: brand } })).toBe(0);
  });
});

describe('editing a specification', () => {
  it('validates fields and ranges, clears with null, and stamps verification', async () => {
    const { tree } = await imported();
    const id = tree.models.find((m) => m.name === 'Beta 30')!.variants[0]!.id;

    const unknown = await admin.put(`/admin/tractors/variants/${id}/spec`, { nonsense: 1 }).expect(422);
    expect(unknown.body.errors[0]).toMatchObject({ field: 'nonsense' });
    await admin.put(`/admin/tractors/variants/${id}/spec`, { engineHp: 600 }).expect(422);
    await admin.put(`/admin/tractors/variants/${id}/spec`, { cylinders: 2.5 }).expect(422);
    await admin.put(`/admin/tractors/variants/${id}/spec`, { engineType: 'x'.repeat(201) }).expect(422);
    await admin.put(`/admin/tractors/variants/${id}/spec`, { isVerified: 'yes' }).expect(400);

    const first = await admin.put(`/admin/tractors/variants/${id}/spec`, { engineType: 'Diesel', engineHp: 30, extra: [{ group: 'Cab', label: 'Seat', value: 'Suspension seat' }], source: 'Maker brochure' }).expect(200);
    expect(first.body.spec).toMatchObject({ engineType: 'Diesel', engineHp: 30, isVerified: false, verifiedAt: null, source: 'Maker brochure' });

    const noLink = await admin.put(`/admin/tractors/variants/${id}/spec`, { isVerified: true }).expect(422);
    expect(noLink.body.code).toBe('SPEC_SOURCE_REQUIRED');
    const verified = await admin.put(`/admin/tractors/variants/${id}/spec`, { isVerified: true, sourceUrl: 'https://example.org/specs/alpha-45' }).expect(200);
    expect(verified.body.spec.isVerified).toBe(true);
    expect(verified.body.spec.verifiedAt).toEqual(expect.any(String));
    expect(verified.body.spec.engineType).toBe('Diesel'); // untouched fields stay

    const cleared = await admin.put(`/admin/tractors/variants/${id}/spec`, { engineType: null, isVerified: false }).expect(200);
    expect(cleared.body.spec).toMatchObject({ engineType: null, isVerified: false, verifiedAt: null });
    expect(await prisma.auditLog.count({ where: { entityId: id, action: 'catalogue.spec_put' } })).toBe(3); // the refused attempts leave no audit row
  });

  it('will not call a specification verified without the link it was checked against', async () => {
    const { tree } = await imported();
    const id = tree.models.find((m) => m.name === 'Beta 30')!.variants[0]!.id;
    const put = (body: object) => admin.put(`/admin/tractors/variants/${id}/spec`, body);

    // the link must be a full https address
    for (const sourceUrl of ['http://example.org/a', 'javascript:alert(1)', 'example.org/a', 'https://has space.example.org', 'https://nodot', `https://example.org/${'x'.repeat(500)}`, 42]) {
      const res = await put({ sourceUrl, engineHp: 30 }).expect(422);
      expect(res.body.errors[0], String(sourceUrl)).toMatchObject({ field: 'sourceUrl' });
    }
    await put({ isVerified: true }).expect(422);
    const ok = await put({ isVerified: true, sourceUrl: 'https://example.org/specs/alpha-45', source: "Manufacturer's product page" }).expect(200);
    expect(ok.body.spec).toMatchObject({ isVerified: true, sourceUrl: 'https://example.org/specs/alpha-45', source: "Manufacturer's product page" });

    // while verified, the link cannot be taken away; unverifying first (or at the same time) allows it
    const clearOnly = await put({ sourceUrl: null }).expect(422);
    expect(clearOnly.body.code).toBe('SPEC_SOURCE_REQUIRED');
    expect((await admin.get(`/admin/tractors/variants/${id}`).expect(200)).body.spec.sourceUrl).toBe('https://example.org/specs/alpha-45');
    const both = await put({ sourceUrl: null, isVerified: false }).expect(200);
    expect(both.body.spec).toMatchObject({ isVerified: false, sourceUrl: null });
  });

  it('is enforced by the database too, so no code path can store an unsourced verified specification', async () => {
    const { tree } = await imported();
    const variant = tree.models.find((m) => m.name === 'Alpha 45')!.variants[0]!;
    const spec = await prisma.tractorSpec.findUniqueOrThrow({ where: { variantId: variant.id } });
    await expect(prisma.tractorSpec.update({ where: { id: spec.id }, data: { isVerified: true, verifiedAt: new Date() } })).rejects.toThrow();
    await expect(prisma.tractorSpec.update({ where: { id: spec.id }, data: { sourceUrl: 'http://example.org/not-https' } })).rejects.toThrow();
    const after = await prisma.tractorSpec.findUniqueOrThrow({ where: { id: spec.id } });
    expect(after).toMatchObject({ isVerified: false, sourceUrl: null });
  });

  it('shows customers and mechanics the grouped, labelled specification with units, and the unverified flag', async () => {
    const { tree } = await imported();
    const model = tree.models.find((m) => m.name === 'Alpha 45')!;
    const world = await createWorld(prisma);
    const customer = await createCustomer(app, prisma, world);
    const res = await customer.api.get(`/catalogue/tractor-models/${model.id}`).expect(200);
    expect(res.body.name).toBe('Alpha 45');
    const variant = res.body.variants.find((v: { name: string }) => v.name === '2WD');
    expect(variant.spec.isVerified).toBe(false);
    expect(variant.spec.source).toBe('E2E sample, not real data');
    const engine = variant.spec.groups.find((g: { title: string }) => g.title === 'Engine');
    expect(engine.rows).toEqual(expect.arrayContaining([{ label: 'Engine power', value: '45 hp' }, { label: 'Cylinders', value: '3' }]));
    const electrical = variant.spec.groups.find((g: { title: string }) => g.title === 'Battery and electrical');
    expect(electrical.rows[0]).toEqual({ label: 'Battery', value: '12 V, 75 Ah' });
    // A field nobody entered is left out, not shown as zero.
    expect(JSON.stringify(variant.spec.groups)).not.toContain('Maximum torque');
    await customer.api.get('/catalogue/tractor-models/00000000-0000-4000-8000-000000000000').expect(404);
  });
});

describe('variants', () => {
  it('adds, renames and switches off a variant, refusing duplicates and impossible years', async () => {
    const { tree } = await imported();
    const model = tree.models.find((m) => m.name === 'Alpha 45')!;
    const created = await admin.post(`/admin/tractors/models/${model.id}/variants`, { name: 'Cab', driveType: '4WD', yearFrom: 2024 }).expect(201);
    expect((await admin.post(`/admin/tractors/models/${model.id}/variants`, { name: 'cab' }).expect(409)).body.code).toBe('VARIANT_EXISTS');
    expect((await admin.post(`/admin/tractors/models/${model.id}/variants`, { name: 'Bad', yearFrom: 2024, yearTo: 2020 }).expect(400)).body.code).toBe('VARIANT_YEARS');
    await admin.patch(`/admin/tractors/variants/${created.body.id}`, { name: 'Cab Plus' }).expect(200);
    await admin.patch(`/admin/tractors/variants/${created.body.id}`, { isActive: false }).expect(200);
    const customerView = await (await createCustomer(app, prisma, await createWorld(prisma))).api.get(`/catalogue/tractor-models/${model.id}`).expect(200);
    expect(customerView.body.variants.map((v: { name: string }) => v.name)).not.toContain('Cab Plus');
  });
});

describe('the customer chooses brand, model, variant, purchase year', () => {
  const thisYear = new Date().getFullYear();

  it('stores the variant and purchase year and works out the age, never storing it', async () => {
    const { tree } = await imported();
    const model = tree.models.find((m) => m.name === 'Alpha 45')!;
    const variant = model.variants.find((v) => v.name === '4WD')!;
    const customer = await createCustomer(app, prisma, await createWorld(prisma));
    const res = await customer.api.post('/customer/tractors', { tractorModelId: model.id, tractorVariantId: variant.id, purchaseYear: thisYear - 3, manufacturingYear: thisYear - 4, registrationNumber: `E2E${tag()}` }).expect(201);
    expect(res.body).toMatchObject({ tractorVariantId: variant.id, variantName: '4WD', purchaseYear: thisYear - 3, ageYears: 3, photoUrl: null });

    const changed = await customer.api.patch(`/customer/tractors/${res.body.id}`, { purchaseYear: thisYear }).expect(200);
    expect(changed.body).toMatchObject({ purchaseYear: thisYear, ageYears: 0, variantName: '4WD' });
  });

  it('picks the only variant when a model has just one, so every tractor resolves to a specification', async () => {
    const { tree } = await imported();
    const beta = tree.models.find((m) => m.name === 'Beta 30')!;
    const customer = await createCustomer(app, prisma, await createWorld(prisma));
    const res = await customer.api.post('/customer/tractors', { tractorModelId: beta.id, registrationNumber: `E2E${tag()}` }).expect(201);
    expect(res.body.variantName).toBe('Standard');
  });

  it('refuses a variant from another model, a future purchase year, and buying before it was made', async () => {
    const { tree } = await imported();
    const alpha = tree.models.find((m) => m.name === 'Alpha 45')!;
    const beta = tree.models.find((m) => m.name === 'Beta 30')!;
    const customer = await createCustomer(app, prisma, await createWorld(prisma));
    const reg = () => `E2E${tag()}`;
    expect((await customer.api.post('/customer/tractors', { tractorModelId: beta.id, tractorVariantId: alpha.variants[0]!.id, registrationNumber: reg() }).expect(422)).body.code).toBe('TRACTOR_VARIANT_MISMATCH');
    expect((await customer.api.post('/customer/tractors', { tractorModelId: alpha.id, purchaseYear: thisYear + 1, registrationNumber: reg() }).expect(422)).body.code).toBe('PURCHASE_YEAR_IN_FUTURE');
    expect((await customer.api.post('/customer/tractors', { tractorModelId: alpha.id, manufacturingYear: 2021, purchaseYear: 2019, registrationNumber: reg() }).expect(422)).body.code).toBe('PURCHASE_BEFORE_MANUFACTURE');
    await customer.api.post('/customer/tractors', { tractorModelId: alpha.id, purchaseYear: 1900, registrationNumber: reg() }).expect(400);
  });

  it('shows the assigned mechanic the specification, and the spare parts recorded as fitting this tractor', async () => {
    const { tree } = await imported();
    const alpha = tree.models.find((m) => m.name === 'Alpha 45')!;
    const v2 = alpha.variants.find((v) => v.name === '2WD')!;
    const v4 = alpha.variants.find((v) => v.name === '4WD')!;
    const world = await createWorld(prisma);
    const site = randomPoint();
    const customer = await createCustomer(app, prisma, world);
    const mechanic = await createMechanic(app, prisma, world, { at: northBy(site, 2) });
    const mine = await customer.api.post('/customer/tractors', { tractorModelId: alpha.id, tractorVariantId: v2.id, registrationNumber: `E2E${tag()}` }).expect(201);

    const filter = (await admin.post('/admin/tractors/parts', { name: `Oil filter ${tag()}`, brand: 'Acme', partNumber: `OF-${tag()}`, categoryName: 'Filters', referencePrice: '350.50' }).expect(201)).body.id as string;
    const pad = (await admin.post('/admin/tractors/parts', { name: `Brake pad ${tag()}` }).expect(201)).body.id as string;
    const only4wd = (await admin.post('/admin/tractors/parts', { name: `Front axle seal ${tag()}` }).expect(201)).body.id as string;
    const modelFit = await admin.post('/admin/tractors/fitments', { sparePartId: filter, tractorModelId: alpha.id, position: 'engine' }).expect(201);
    await admin.post('/admin/tractors/fitments', { sparePartId: pad, tractorVariantId: v2.id, notes: 'Oil immersed type' }).expect(201);
    await admin.post('/admin/tractors/fitments', { sparePartId: only4wd, tractorVariantId: v4.id }).expect(201);

    expect((await admin.post('/admin/tractors/fitments', { sparePartId: filter, tractorModelId: alpha.id }).expect(409)).body.code).toBe('FITMENT_EXISTS');
    expect((await admin.post('/admin/tractors/fitments', { sparePartId: filter }).expect(400)).body.code).toBe('FITMENT_TARGET');
    expect((await admin.post('/admin/tractors/fitments', { sparePartId: filter, tractorModelId: alpha.id, tractorVariantId: v2.id }).expect(400)).body.code).toBe('FITMENT_TARGET');

    const booking = (await customer.api.post('/bookings', { ...bookingBody(world, customer, { at: site, tractorId: mine.body.id }) }).expect(201)).body;
    await admin.post(`/admin/bookings/${booking.id}/assign`, { mechanicId: mechanic.mechanicId }).expect(200);
    const job = (await mechanic.api.get(`/mechanic/jobs/${booking.id}`).expect(200)).body;

    expect(job.technicalSheet.variant).toMatchObject({ name: '2WD', driveType: '2WD' });
    expect(job.technicalSheet.spec.groups.map((g: { title: string }) => g.title)).toEqual(expect.arrayContaining(['Engine', 'Transmission', 'Clutch, brakes and steering', 'Battery and electrical']));
    const parts = job.technicalSheet.compatibleParts as { name: string; position: string | null; notes: string | null; partNumber: string | null; category: string | null }[];
    expect(parts.map((p) => p.name).sort()).toEqual([expect.stringContaining('Brake pad'), expect.stringContaining('Oil filter')]);
    expect(parts.find((p) => p.name.startsWith('Oil filter'))).toMatchObject({ position: 'engine', category: 'Filters' });
    expect(parts.find((p) => p.name.startsWith('Brake pad'))).toMatchObject({ notes: 'Oil immersed type' });

    await admin.delete(`/admin/tractors/fitments/${modelFit.body.id}`).expect(200);
    const after = (await mechanic.api.get(`/mechanic/jobs/${booking.id}`).expect(200)).body.technicalSheet.compatibleParts as { name: string }[];
    expect(after.map((p) => p.name)).toEqual([expect.stringContaining('Brake pad')]);

    const listed = (await admin.get(`/admin/tractors/parts?search=${encodeURIComponent('Oil filter')}`).expect(200)).body as { id: string; referencePrice: string | null; fitsCount: number }[];
    expect(listed.find((p) => p.id === filter)).toMatchObject({ referencePrice: '350.50', fitsCount: 0 });
  });
});

describe('pictures', () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('catalogue picture')]);
  const putImage = (path: string, token: string, body: Buffer | string, type = 'image/png') => request(app.getHttpServer()).put(`/api/v1${path}`).set('Authorization', `Bearer ${token}`).set('Content-Type', type).send(body);

  it('sets a catalogue picture that every signed-in person can see, and nobody else', async () => {
    const { tree } = await imported();
    const model = tree.models[0]!;
    const set = await putImage(`/admin/tractors/models/${model.id}/image`, adminToken, png).expect(200);
    expect(set.body.imageUrl).toMatch(/^\/files\//);
    const customer = await createCustomer(app, prisma, await createWorld(prisma));
    const seen = await request(app.getHttpServer()).get(`/api/v1${set.body.imageUrl as string}`).set('Authorization', `Bearer ${customer.token}`).expect(200);
    expect(seen.headers['content-type']).toBe('image/png');
    expect(Buffer.compare(seen.body as Buffer, png)).toBe(0);
    await request(app.getHttpServer()).get(`/api/v1${set.body.imageUrl as string}`).expect(401);
    expect((await customer.api.get(`/catalogue/tractor-models/${model.id}`).expect(200)).body.imageUrl).toBe(set.body.imageUrl);
    await putImage(`/admin/tractors/models/${model.id}/image`, customer.token, png).expect(403);
  });

  it('checks the real bytes, not what the client claims, and the size', async () => {
    const { tree } = await imported();
    const id = tree.models[0]!.id;
    const script = await putImage(`/admin/tractors/models/${id}/image`, adminToken, '<script>alert(1)</script>').expect(422);
    expect(script.body.code).toBe('IMAGE_TYPE_NOT_ALLOWED');
    await putImage(`/admin/tractors/models/${id}/image`, adminToken, Buffer.from('GIF89a....')).expect(422);
    const huge = Buffer.concat([png, Buffer.alloc(7 * 1024 * 1024)]);
    await putImage(`/admin/tractors/models/${id}/image`, adminToken, huge).expect(413);
    // A body sent as something other than a picture type is never treated as a picture.
    expect((await request(app.getHttpServer()).put(`/api/v1/admin/tractors/models/${id}/image`).set('Authorization', `Bearer ${adminToken}`).set('Content-Type', 'application/json').send({ a: 1 }).expect(422)).body.code).toBe('IMAGE_REQUIRED');
    expect(await prisma.file.count({ where: { mimeType: 'text/html' } })).toBe(0);
  });

  it('answers 404, not 403, for a file that does not exist or that you may not see', async () => {
    const customer = await createCustomer(app, prisma, await createWorld(prisma));
    await customer.api.get('/files/00000000-0000-4000-8000-000000000000').expect(404);
    await customer.api.get('/files/not-a-uuid').expect(400);
  });
});
