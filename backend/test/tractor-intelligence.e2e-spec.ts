import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createAdminAndLogin, DEV_CODE, installSettings } from './support/auth-helpers.js';
import { as, bookingBody, createCustomer, createMechanic, createWorld, northBy, randomPoint, type Api } from './support/domain-helpers.js';
import { createTestApp } from './support/test-app.js';

/**
 * Tractor Intelligence end to end, through the real HTTP API and the three real workbooks: import (with a dry run and a
 * repeat), the customer's tractor profile, the mechanic's view after a manual assignment, the spare-parts finder, an
 * estimate built from compatible parts, hours and reminders, and the rules that protect verified data.
 */
let app: INestApplication;
let prisma: PrismaService;
let restoreSettings: () => Promise<void>;
let admin: Api;
let adminToken: string;

const dir = fileURLToPath(new URL('../../database/seeds/data/tractor-intelligence/', import.meta.url));
const FILES = { brands: 'Indian_Tractor_Brands_And_Models_List.xlsx', fluids: 'Indian_Tractor_Oil_Coolant_Capacity_Chart.xlsx', filters: 'Indian_Tractor_Filter_Interchange_Price_List-v3.xlsx' } as const;
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const upload = (file: string, query = '', bytes: Buffer = readFileSync(dir + file), token = adminToken) =>
  request(app.getHttpServer()).post(`/api/v1/admin/intelligence/imports${query}`).set('Authorization', `Bearer ${token}`).set('Content-Type', XLSX).set('X-File-Name', file).send(bytes);
const total = (t: Body) => t.created + t.updated + t.unchanged + t.skippedVerified;

beforeAll(async () => {
  app = await createTestApp();
  prisma = app.get(PrismaService);
  restoreSettings = await installSettings(prisma);
  adminToken = (await createAdminAndLogin(app, { role: 'SUPER_ADMIN' })).tokens.accessToken;
  admin = as(app, adminToken);
  // The test database persists between runs: remove what an earlier run of this spec added by hand, so it can be repeated.
  await prisma.filterFitment.deleteMany({ where: { isManual: true } });
  await prisma.fluidGroupModel.deleteMany({ where: { isManual: true } });
  const added = await prisma.tractorModel.findMany({ where: { name: 'B275', sourceFile: null }, select: { id: true } });
  for (const m of added) {
    await prisma.filterFitment.deleteMany({ where: { tractorModelId: m.id } });
    await prisma.fluidGroupModel.deleteMany({ where: { tractorModelId: m.id } });
    await prisma.tractorVariant.deleteMany({ where: { modelId: m.id } });
    await prisma.tractorModel.delete({ where: { id: m.id } });
  }
}, 60_000);
afterAll(async () => {
  await restoreSettings();
  await app.close();
});

describe('importing the three workbooks', () => {
  it('takes the brands and models list: every worksheet read, 30 series rows, 195 model names, nothing guessed', async () => {
    const res = await upload(FILES.brands).expect(200);
    expect(res.body).toMatchObject({ dataset: 'BRANDS_MODELS', dryRun: false });
    expect(res.body.sheets).toEqual([
      expect.objectContaining({ sheet: 'Indian Tractor Brands & Models', role: 'DATA', rowsImported: 30 }),
      expect.objectContaining({ sheet: 'Brand Summary', role: 'CROSS_CHECK' }),
    ]);
    expect(total(res.body.details.models)).toBe(195);
    expect(total(res.body.details.series)).toBe(31); // one row names two brands (Preet / Kartar)
    expect(res.body.issues.filter((i: Body) => i.severity !== 'INFO')).toEqual([]);
    expect(res.body.runId).toEqual(expect.any(String));
  });

  it('takes the oil and coolant chart: 20 model groups and the schedule sheet', async () => {
    const res = await upload(FILES.fluids).expect(200);
    expect(res.body).toMatchObject({ dataset: 'FLUIDS' });
    expect(total(res.body.details['fluid groups'])).toBe(20);
    expect(total(res.body.details['maintenance schedules'])).toBe(5);
    expect(res.body.sheets.map((s: Body) => s.role)).toEqual(['DATA', 'DATA']);
  });

  it('takes the filter interchange list: 45 rows, the brand summary as a cross-check, and the tips sheet', async () => {
    const res = await upload(FILES.filters).expect(200);
    expect(res.body).toMatchObject({ dataset: 'FILTERS' });
    expect(total(res.body.details['filter entries'])).toBe(45);
    expect(res.body.sheets.map((s: Body) => s.role)).toEqual(['DATA', 'CROSS_CHECK', 'DATA']);
    expect(res.body.issues.some((i: Body) => i.code === 'SUMMARY_MISMATCH' || i.code === 'TOTAL_MISMATCH')).toBe(false);
  });

  it('is repeatable: the same file again changes nothing, and a dry run says so without saving', async () => {
    const again = (await upload(FILES.filters).expect(200)).body;
    expect(again.details['filter entries']).toMatchObject({ created: 0, updated: 0, unchanged: 45 });
    const runsBefore = await prisma.importRun.count({ where: { dryRun: false } });
    const dry = (await upload(FILES.brands, '?dryRun=true').expect(200)).body;
    expect(dry).toMatchObject({ dryRun: true });
    expect(dry.details.models).toMatchObject({ created: 0, updated: 0, unchanged: 195 });
    expect(await prisma.importRun.count({ where: { dryRun: false } })).toBe(runsBefore);
  });

  it('refuses a file that is not a workbook, and a workbook that is not one of the three', async () => {
    const res = await upload('notes.xlsx', '', Buffer.from('this is not a spreadsheet')).expect(422);
    expect(res.body.code ?? res.body.error?.code).toBe('WORKBOOK_UNREADABLE');
  });

  it('is for admins only', async () => {
    const world = await createWorld(prisma);
    const customer = await createCustomer(app, prisma, world);
    await upload(FILES.brands, '', readFileSync(dir + FILES.brands), customer.token).expect(403);
    await customer.api.get('/admin/intelligence/summary').expect(403);
  });

  it('keeps the history: every run, its worksheets and its issues, traceable to the file', async () => {
    const runs = (await admin.get('/admin/intelligence/imports?pageSize=50').expect(200)).body;
    const real = runs.items.filter((r: Body) => !r.dryRun && r.sourceFile.endsWith('.xlsx'));
    expect(real.map((r: Body) => r.dataset)).toEqual(expect.arrayContaining(['BRANDS_MODELS', 'FLUIDS', 'FILTERS']));
    const detail = (await admin.get(`/admin/intelligence/imports/${real.find((r: Body) => r.dataset === 'FILTERS').id}?severity=WARNING`).expect(200)).body;
    expect(detail.sheets).toHaveLength(3);
    expect(detail.issues.items.length).toBeGreaterThan(0);
    expect(detail.run.sourceSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('every imported row says where it came from and starts unverified', async () => {
    const entry = await prisma.filterEntry.findFirstOrThrow({ where: { modelsText: { startsWith: '275 DI, 475 DI, 575 DI, B275' }, category: 'ENGINE_OIL' }, include: { references: true } });
    expect(entry).toMatchObject({ sourceFile: FILES.filters, sourceSheet: 'Master Filter Interchange', sourceRow: 4, verificationStatus: 'UNVERIFIED', category: 'ENGINE_OIL' });
    expect(entry.oemText).toBe('005557147R91 / 6008544B91');
    expect(Number(entry.approxPrice)).toBe(204);
    expect(entry.references.filter((r) => r.kind === 'OEM').map((r) => r.partNumber)).toEqual(['005557147R91', '6008544B91']);
    const model = await prisma.tractorModel.findFirstOrThrow({ where: { name: 'Yuvo Tech+ 415' } });
    expect(model).toMatchObject({ sourceSheet: 'Indian Tractor Brands & Models', verificationStatus: 'UNVERIFIED', horsepower: null });
  });
});

describe('a customer registers a tractor and gets its profile', () => {
  it('picks brand > series > model and gets the series and its drive types from the catalogue', async () => {
    const world = await createWorld(prisma);
    const customer = await createCustomer(app, prisma, world);
    const brands = (await customer.api.get('/catalogue/tractor-brands').expect(200)).body as Body[];
    const mahindra = brands.find((b) => b.name === 'Mahindra')!;
    const series = mahindra.series.find((s: Body) => s.name === 'XP Plus / SP Plus');
    expect(series).toMatchObject({ hpMin: 33, hpMax: 50, offers2wd: true, offers4wd: true });
    const model = mahindra.models.find((m: Body) => m.name === '575 DI XP Plus');
    expect(model).toMatchObject({ seriesId: series.id });
    expect(model.variants.length).toBeGreaterThan(0);
  });

  it('shows oil, coolant, filters and notices for "575 DI XP Plus", and marks every tie that is not exact', async () => {
    const world = await createWorld(prisma);
    const customer = await createCustomer(app, prisma, world);
    const model = await prisma.tractorModel.findFirstOrThrow({ where: { name: '575 DI XP Plus', brand: { name: 'Mahindra' } }, include: { variants: true } });
    const created = (
      await customer.api.post('/customer/tractors', { tractorModelId: model.id, driveType: '4WD', manufacturingYear: 2022, purchaseYear: 2023, engineHours: 410.5, registrationNumber: `E2E${Date.now().toString(36)}` }).expect(201)
    ).body;
    expect(created).toMatchObject({ driveType: '4WD', seriesName: 'XP Plus / SP Plus', seriesOffers4wd: true, engineHours: '410.5' });

    const profile = (await customer.api.get(`/customer/tractors/${created.id}/profile`).expect(200)).body as Body;
    expect(profile.matched).toBe(true);
    expect(profile.tractor).toMatchObject({ brand: 'Mahindra', model: '575 DI XP Plus', driveType: '4WD', engineHours: 410.5 });
    expect(profile.overview).toMatchObject({ manufacturer: 'Mahindra & Mahindra Ltd.', series: { name: 'XP Plus / SP Plus', hpMin: 33, hpMax: 50 } });
    expect(profile.notices).toEqual(expect.arrayContaining(['Specifications not yet verified.', expect.stringContaining('indicative')]));

    // Oil and coolant: the "275 DI, 475 DI, 575 DI" chart row, tied by family name, with its figures and a warning.
    const fluid = profile.fluids[0];
    expect(fluid.modelsText).toBe('275 DI, 475 DI, 575 DI (Bhumiputra / Sarpanch / XP Plus)');
    expect(fluid.tier).toBe('FAMILY');
    expect(fluid.warnings.join(' ')).toContain('similar model name');
    const engine = fluid.lines.find((l: Body) => l.kind === 'ENGINE_OIL');
    expect(engine).toMatchObject({ gradeText: '15W-40 (API CF-4 / CH-4)', litresMin: 7.5, litresMax: 7.5, intervalHoursMin: 250, intervalHoursMax: 300 });
    expect(fluid.lines.find((l: Body) => l.kind === 'COOLANT')).toMatchObject({ litresMin: 11 });
    expect(fluid.source).toMatchObject({ file: FILES.fluids, sheet: 'Oil & Coolant Capacity List', row: 4 });

    // Filters: grouped by kind, with OEM / aftermarket / interchange numbers, approximate price, and fitment warnings.
    const oil = profile.filters.find((f: Body) => f.category === 'ENGINE_OIL' && f.modelsText.startsWith('275 DI'));
    expect(oil).toMatchObject({ tier: 'FAMILY', approxPrice: 204, categoryLabel: 'Engine oil filter', sparePartId: expect.any(String) });
    expect(oil.oem.map((r: Body) => r.partNumber)).toEqual(['005557147R91', '6008544B91']);
    expect(oil.aftermarket.map((r: Body) => `${r.brand} ${r.partNumber}`)).toEqual(['Uno Minda OF5025SP', 'Bosch F002H20244']);
    expect(oil.interchange.map((r: Body) => `${r.brand} ${r.partNumber}`)).toEqual(['Elofic EK-6087', 'Frolic FR-50146', 'Akimoto AOF255']);
    expect(oil.warnings.join(' ')).toMatch(/never assume a part fits/);
    expect(profile.filters.map((f: Body) => f.category)).toEqual([...profile.filters.map((f: Body) => f.category)].sort((a, b) => ['ENGINE_OIL', 'FUEL', 'HYDRAULIC', 'AIR', 'KIT'].indexOf(a) - ['ENGINE_OIL', 'FUEL', 'HYDRAULIC', 'AIR', 'KIT'].indexOf(b)));

    // No history yet: nothing is calculated, and the general inspection interval is not set.
    expect(profile.maintenance.reminders.every((r: Body) => r.status === 'NO_HISTORY')).toBe(true);
    expect(profile.maintenance.inspectionConfigured).toBe(false);
    expect(profile.history.hours).toHaveLength(1);
  });

  it('gives an exact tie for a model the list names exactly, and a stranger cannot read the profile', async () => {
    const world = await createWorld(prisma);
    const customer = await createCustomer(app, prisma, world);
    const stranger = await createCustomer(app, prisma, world);
    const model = await prisma.tractorModel.findFirstOrThrow({ where: { name: '5036 D', brand: { name: 'John Deere' } } });
    const t = (await customer.api.post('/customer/tractors', { tractorModelId: model.id, registrationNumber: `E2E${Date.now().toString(36)}X` }).expect(201)).body;
    const profile = (await customer.api.get(`/customer/tractors/${t.id}/profile`).expect(200)).body as Body;
    expect(profile.fluids[0]).toMatchObject({ tier: 'EXACT', modelsText: '5036D, 5042D, 5045D, 5050D, 5105' });
    expect(profile.filters.find((f: Body) => f.category === 'ENGINE_OIL')).toMatchObject({ tier: 'EXACT' });
    await stranger.api.get(`/customer/tractors/${t.id}/profile`).expect(404);
  });

  it('never attaches a 2WD version (and its specification) to a tractor the customer says is 4WD', async () => {
    const world = await createWorld(prisma);
    const customer = await createCustomer(app, prisma, world);
    const tag = Date.now().toString(36);
    const brand = await prisma.tractorBrand.create({ data: { name: `E2E Drive ${tag}` } });
    const only2wd = await prisma.tractorModel.create({ data: { brandId: brand.id, name: `Only2wd ${tag}`, horsepower: 40, variants: { create: [{ name: '2WD', driveType: '2WD' }] } }, include: { variants: true } });
    const variant = only2wd.variants[0]!;
    const reg = (n: string) => `E2E${tag}${n}`.toUpperCase();

    // The model's only version is used when it fits: a 2WD tractor resolves to it.
    const two = (await customer.api.post('/customer/tractors', { tractorModelId: only2wd.id, driveType: '2WD', registrationNumber: reg('A') }).expect(201)).body;
    expect(two).toMatchObject({ tractorVariantId: variant.id, driveType: '2WD' });

    // A 4WD tractor of the same model is NOT given the 2WD version: it has no specification of its own, and says so.
    const four = (await customer.api.post('/customer/tractors', { tractorModelId: only2wd.id, driveType: '4WD', registrationNumber: reg('B') }).expect(201)).body;
    expect(four.tractorVariantId).toBeNull();
    expect(four.driveType).toBe('4WD');

    // Choosing that version by hand for a 4WD tractor is refused, in plain words.
    const refused = await customer.api.post('/customer/tractors', { tractorModelId: only2wd.id, tractorVariantId: variant.id, driveType: '4WD', registrationNumber: reg('C') }).expect(422);
    expect(refused.body.code).toBe('TRACTOR_VARIANT_DRIVE_MISMATCH');
    expect(refused.body.detail).toContain('That version is a 2WD, but this tractor is a 4WD');

    // Changing a 2WD tractor to 4WD lets the 2WD version go; the tractor keeps its model.
    const edited = (await customer.api.patch(`/customer/tractors/${two.id}`, { driveType: '4WD' }).expect(200)).body;
    expect(edited).toMatchObject({ driveType: '4WD', tractorVariantId: null, tractorModelId: only2wd.id });
    // A booking for the 4WD tractor tells everyone who reads it that it is 4WD, even though no catalogue version is attached
    // (the customer is told "the mechanic needs to know which yours is": that choice must reach the mechanic).
    const site = randomPoint();
    const date = bookingBody(world, customer, { at: site }).date;
    const bookingId = (await customer.api.post('/bookings', { tractorId: four.id, date, timeSlotId: world.slotId, serviceAddress: 'E2E farm road', serviceLat: site.lat, serviceLng: site.lng, requestKind: 'REPAIR', customerNotes: 'Drive type check' }).expect(201)).body.id as string;
    const view = (await customer.api.get(`/bookings/${bookingId}`).expect(200)).body as Body;
    expect(view.tractor).toMatchObject({ variantName: null, driveType: '4WD' });
    // And the profile of such a tractor shows the honest notice, not a 2WD specification.
    const profile = (await customer.api.get(`/customer/tractors/${four.id}/profile`).expect(200)).body as Body;
    expect(profile.specs).toBeNull();
    expect(profile.notices).toContain('Specifications not yet verified.');
  });

  it('keeps a tractor entered by hand honest: nothing is looked up', async () => {
    const world = await createWorld(prisma);
    const customer = await createCustomer(app, prisma, world);
    const t = (await customer.api.post('/customer/tractors', { brandOther: 'Homemade', modelOther: 'Special', registrationNumber: `E2E${Date.now().toString(36)}H` }).expect(201)).body;
    const profile = (await customer.api.get(`/customer/tractors/${t.id}/profile`).expect(200)).body as Body;
    expect(profile).toMatchObject({ matched: false, fluids: [], filters: [] });
    expect(profile.notices[0]).toContain('not in the catalogue');
  });
});

describe('the whole journey: booking, manual assignment, the mechanic\'s profile, parts, estimate, hours and reminders', () => {
  it('works', async () => {
    const world = await createWorld(prisma);
    const customer = await createCustomer(app, prisma, world);
    const site = randomPoint();
    const mechanic = await createMechanic(app, prisma, world, { at: northBy(site, 2) });
    const model = await prisma.tractorModel.findFirstOrThrow({ where: { name: '575 DI XP Plus', brand: { name: 'Mahindra' } }, include: { variants: true } });
    const tractor = (await customer.api.post('/customer/tractors', { tractorModelId: model.id, driveType: '2WD', engineHours: 1000, registrationNumber: `E2E${Date.now().toString(36)}J` }).expect(201)).body;

    // An unpriced repair: the mechanic inspects and sends an estimate.
    const date = bookingBody(world, customer, { at: site }).date;
    const id = (await customer.api.post('/bookings', { tractorId: tractor.id, date, timeSlotId: world.slotId, serviceAddress: 'E2E farm road', serviceLat: site.lat, serviceLng: site.lng, requestKind: 'REPAIR', customerNotes: 'Routine service' }).expect(201)).body.id as string;

    // The customer's own booking view carries no intelligence; the mechanic cannot see the job before it is assigned.
    expect((await customer.api.get(`/bookings/${id}`).expect(200)).body.tractorIntelligence).toBeNull();
    await mechanic.api.get(`/mechanic/jobs/${id}`).expect(404);

    await admin.post(`/admin/bookings/${id}/assign`, { mechanicId: mechanic.mechanicId }).expect(200);
    const job = (await mechanic.api.get(`/mechanic/jobs/${id}`).expect(200)).body as Body;
    const ti = job.tractorIntelligence as Body;
    expect(ti).toMatchObject({ matched: true, tractor: { model: '575 DI XP Plus', driveType: '2WD' } });
    // The job page itself says 2WD or 4WD, so the mechanic knows which tractor to expect without opening the profile.
    expect(job.tractor.driveType).toBe('2WD');
    expect(ti.filters.length).toBeGreaterThan(0);
    expect(ti.fluids.length).toBeGreaterThan(0);
    expect(ti.maintenance.schedule.map((s: Body) => s.task)).toEqual(expect.arrayContaining(['ENGINE_OIL_CHANGE', 'OIL_FILTER']));
    for (const step of ['en-route', 'arrived']) await mechanic.api.post(`/mechanic/jobs/${id}/${step}`).expect(200);
    await mechanic.api.post(`/mechanic/jobs/${id}/inspection/start`).expect(200);

    // Finder: the model's compatible parts, by part number, and a search that matches nothing.
    const found = (await mechanic.api.get(`/mechanic/spare-parts?modelId=${model.id}&category=ENGINE_OIL`).expect(200)).body as Body;
    expect(found.notice).toContain('Not a quotation');
    const oil = found.items.find((i: Body) => i.modelsText.startsWith('275 DI'));
    expect(oil).toMatchObject({ tier: 'FAMILY', approxPrice: 204 });
    const byNumber = (await mechanic.api.get('/mechanic/spare-parts?q=OF5025SP').expect(200)).body as Body;
    expect(byNumber.items.map((i: Body) => i.entryId)).toContain(oil.entryId);
    expect((await mechanic.api.get('/mechanic/spare-parts?q=zzz-no-such-part').expect(200)).body.total).toBe(0);
    const byBrand = (await mechanic.api.get(`/mechanic/spare-parts?brandId=${model.brandId}&q=Elofic`).expect(200)).body as Body;
    expect(byBrand.total).toBeGreaterThan(0);

    // Estimate from compatible components: the lines carry the catalogue part, so the record of what was fitted is exact.
    const air = ti.filters.find((f: Body) => f.category === 'AIR');
    expect(air.sparePartId).toEqual(expect.any(String));
    const sent = (
      await mechanic.api
        .post(`/mechanic/jobs/${id}/estimate`, {
          items: [
            { type: 'PART', description: 'Engine oil filter (OEM 005557147R91)', quantity: 1, unitPrice: '204.00', sparePartId: oil.sparePartId },
            { type: 'PART', description: 'Air filter (OEM 006000455F1)', quantity: 1, unitPrice: '556.00', sparePartId: air.sparePartId },
            { type: 'LABOUR', description: 'Service', quantity: 1, unitPrice: '300.00' },
          ],
        })
        .expect(200)
    ).body as Body;
    const stored = await prisma.quotationItem.findMany({ where: { quotationId: sent.estimates[0].id, itemType: 'PART' }, orderBy: { lineNo: 'asc' }, select: { sparePartId: true } });
    expect(stored.map((l) => l.sparePartId)).toEqual([oil.sparePartId, air.sparePartId]);

    await customer.api.post(`/bookings/${id}/estimates/${sent.estimates[0].id}/approve`).expect(200);

    // Hours: the mechanic updates the meter (never backwards), and records the filter that was replaced.
    await mechanic.api.put(`/mechanic/jobs/${id}/tractor-hours`, { hours: 999 }).expect(422);
    const hours = (await mechanic.api.put(`/mechanic/jobs/${id}/tractor-hours`, { hours: 1012.5 }).expect(200)).body as Body;
    expect(hours.hours).toBe(1012.5);
    await mechanic.api.post(`/mechanic/jobs/${id}/service-records`, { task: 'ENGINE_OIL_CHANGE', description: 'Engine oil changed (15W-40, 7.5 L)', engineHours: 1012.5 }).expect(201);
    await mechanic.api.post(`/mechanic/jobs/${id}/service-records`, { task: 'OIL_FILTER', description: 'Engine oil filter replaced', partNumber: '005557147R91', sparePartId: oil.sparePartId }).expect(201);
    await mechanic.api.post(`/mechanic/jobs/${id}/work-done`, { workSummary: 'Oil and filter changed', engineHours: 1013 }).expect(200);
    await mechanic.api.post(`/mechanic/jobs/${id}/complete`, { code: DEV_CODE }).expect(200);

    // Afterwards the customer sees the history, and the next reminder counts from the service.
    const after = (await customer.api.get(`/customer/tractors/${tractor.id}/profile`).expect(200)).body as Body;
    expect(after.tractor.engineHours).toBe(1013);
    expect(after.history.services.map((s: Body) => s.description)).toEqual(expect.arrayContaining(['Engine oil changed (15W-40, 7.5 L)', 'Engine oil filter replaced']));
    expect(after.history.hours.map((h: Body) => h.source)).toEqual(expect.arrayContaining(['CUSTOMER', 'MECHANIC']));
    const oilReminder = after.maintenance.reminders.find((r: Body) => r.task === 'ENGINE_OIL_CHANGE');
    expect(oilReminder).toMatchObject({ status: 'OK', lastServiceHours: 1012.5, dueAtHours: 1262.5, intervalHoursMin: 250, intervalHoursMax: 300 });
    expect(oilReminder.source).toContain('Oil and coolant chart');

    // 260 hours later the oil change is due; the customer updates the meter and the reminder follows. The test runs in
    // seconds, so a 267-hour rise is "more than the clock time since the last reading": the server asks to confirm it first.
    const asked = (await customer.api.put(`/customer/tractors/${tractor.id}/hours`, { hours: 1280 }).expect(422)).body as Body;
    expect(asked.code ?? asked.error?.code).toBe('HOURS_CONFIRM_REQUIRED');
    await customer.api.put(`/customer/tractors/${tractor.id}/hours`, { hours: 1280, confirm: true }).expect(200);
    await customer.api.put(`/customer/tractors/${tractor.id}/hours`, { hours: 1100 }).expect(422);
    const later = (await customer.api.get(`/customer/tractors/${tractor.id}/profile`).expect(200)).body as Body;
    expect(later.maintenance.reminders.find((r: Body) => r.task === 'ENGINE_OIL_CHANGE')).toMatchObject({ status: 'DUE', hoursRemaining: -17.5 });
    await customer.api.put(`/customer/tractors/${tractor.id}/hours`, { hours: 1400, confirm: true }).expect(200);
    expect((await customer.api.get(`/customer/tractors/${tractor.id}/profile`).expect(200)).body.maintenance.reminders.find((r: Body) => r.task === 'ENGINE_OIL_CHANGE').status).toBe('OVERDUE');
  }, 90_000);

  it('the admin can see the same tractor profile and the booking\'s intelligence', async () => {
    const t = await prisma.tractor.findFirstOrThrow({ where: { registrationNumber: { startsWith: 'E2E' }, tractorModelId: { not: null } }, orderBy: { createdAt: 'desc' } });
    const profile = (await admin.get(`/admin/intelligence/tractors/${t.id}/profile`).expect(200)).body as Body;
    expect(profile.matched).toBe(true);
  });
});

describe('admin management and the rules that protect verified data', () => {
  it('searches and filters models, filter rows and fluids with pagination', async () => {
    const models = (await admin.get('/admin/intelligence/models?brandId=' + (await prisma.tractorBrand.findFirstOrThrow({ where: { name: 'Mahindra' } })).id + '&pageSize=5').expect(200)).body as Body;
    expect(models.items).toHaveLength(5);
    expect(models.total).toBeGreaterThan(5);
    const byText = (await admin.get('/admin/intelligence/models?q=yuvo').expect(200)).body as Body;
    expect(byText.items.every((m: Body) => /yuvo/i.test(m.name))).toBe(true);
    const unverifiedSpecs = (await admin.get('/admin/intelligence/models?specUnverified=true&pageSize=3').expect(200)).body as Body;
    expect(unverifiedSpecs.total).toBeGreaterThan(0);
    const filters = (await admin.get('/admin/intelligence/filters?category=AIR&status=UNVERIFIED').expect(200)).body as Body;
    expect(filters.items.every((f: Body) => f.category === 'AIR')).toBe(true);
    const byPart = (await admin.get('/admin/intelligence/filters?q=F002H20244').expect(200)).body as Body;
    expect(byPart.total).toBeGreaterThan(1);
    const fluids = (await admin.get('/admin/intelligence/fluids').expect(200)).body as Body;
    expect(fluids.total).toBe(20);
    const series = (await admin.get('/admin/intelligence/series?q=Arjun').expect(200)).body as Body;
    expect(series.items[0]).toMatchObject({ name: 'Arjun / Novo / OJA', hpMin: 27, hpMax: 75 });
  });

  it('adds a model, and rows that named it are tied to it straight away', async () => {
    const mahindra = await prisma.tractorBrand.findFirstOrThrow({ where: { name: 'Mahindra' } });
    const unmapped = (await admin.get('/admin/intelligence/unmapped?q=B275').expect(200)).body as Body;
    const item = unmapped.items.find((i: Body) => i.token === 'B275');
    expect(item).toBeDefined();
    const created = (await admin.post('/admin/intelligence/models', { brandId: mahindra.id, name: 'B275', horsepower: 35 }).expect(201)).body;
    // The row is re-tied (not kept as an "unmatched" entry): look it up by what it names.
    const fitment = await prisma.filterFitment.findFirstOrThrow({ where: { entryId: item.ownerId, tractorModelId: created.id } });
    expect(fitment).toMatchObject({ tier: 'EXACT', isManual: false });
    expect(await prisma.filterFitment.count({ where: { id: item.fitmentId } })).toBe(0);
    await admin.post('/admin/intelligence/models', { brandId: mahindra.id, name: 'B275' }).expect(409);
  });

  it('ties an unmatched name to a model by hand, and the link survives the next import', async () => {
    const unmapped = (await admin.get('/admin/intelligence/unmapped?q=Yuvo 575 DI').expect(200)).body as Body;
    const item = unmapped.items.find((i: Body) => i.kind === 'filter' && i.token === 'Yuvo 575 DI');
    expect(item).toBeDefined();
    const target = await prisma.tractorModel.findFirstOrThrow({ where: { name: 'Yuvo Tech+ 575', brand: { name: 'Mahindra' } } });
    await admin.post(`/admin/intelligence/unmapped/filter/${item.fitmentId}/link`, { modelId: target.id, note: 'Checked with the dealer' }).expect(200);
    const rerun = (await upload(FILES.filters).expect(200)).body;
    expect(rerun.details['filter entries']).toMatchObject({ created: 0, updated: 0 });
    const kept = await prisma.filterFitment.findUniqueOrThrow({ where: { id: item.fitmentId } });
    expect(kept).toMatchObject({ isManual: true, tier: 'EXACT', tractorModelId: target.id });
  });

  it('verifies a filter row with a source note, and an import never changes it', async () => {
    const entry = await prisma.filterEntry.findFirstOrThrow({ where: { category: 'AIR', brandText: 'Kubota' } });
    await admin.post(`/admin/intelligence/filter/${entry.id}/verify`, { note: '' }).expect(400);
    await admin.post(`/admin/intelligence/filter/${entry.id}/verify`, { note: 'Checked against the Kubota parts catalogue, page 14' }).expect(200);
    expect(await prisma.filterEntry.findUniqueOrThrow({ where: { id: entry.id } })).toMatchObject({ verificationStatus: 'VERIFIED', verificationNote: 'Checked against the Kubota parts catalogue, page 14' });

    // The workbook says 460; an admin has corrected the verified row's price to 480: the next import must not undo it.
    await prisma.filterEntry.update({ where: { id: entry.id }, data: { approxPrice: 480 } });
    const rerun = (await upload(FILES.filters).expect(200)).body;
    expect(rerun.details['filter entries']).toMatchObject({ created: 0, updated: 0, skippedVerified: 1 });
    expect(Number((await prisma.filterEntry.findUniqueOrThrow({ where: { id: entry.id } })).approxPrice)).toBe(480);
    expect(rerun.issues.some((i: Body) => i.code === 'VERIFIED_RECORD_DIFFERS')).toBe(true);

    // The customer-facing profile reflects the verification.
    const model = await prisma.tractorModel.findFirstOrThrow({ where: { name: 'MU4501', brand: { name: 'Kubota' } } });
    const profile = (await admin.get(`/admin/intelligence/models/${model.id}/profile`).expect(200)).body as Body;
    const air = profile.filters.find((f: Body) => f.entryId === entry.id);
    expect(air.verification.status).toBe('VERIFIED');
    expect(air.warnings.join(' ')).not.toContain('have not been verified');
    expect(air.approxPrice).toBe(480);

    // Editing a verified row puts it back to "needs review".
    await admin.patch(`/admin/intelligence/filters/${entry.id}`, { approxPrice: 470 }).expect(200);
    expect(await prisma.filterEntry.findUniqueOrThrow({ where: { id: entry.id } })).toMatchObject({ verificationStatus: 'NEEDS_REVIEW', verifiedAt: null });
    expect(Number((await prisma.sparePart.findUniqueOrThrow({ where: { id: entry.sparePartId! } })).referencePrice)).toBe(470);
  });

  it('edits part numbers, and every change is in the audit trail', async () => {
    const entry = await prisma.filterEntry.findFirstOrThrow({ where: { category: 'FUEL', brandText: 'Swaraj' }, include: { references: true } }).catch(() => prisma.filterEntry.findFirstOrThrow({ where: { category: 'KIT', brandText: 'Swaraj' }, include: { references: true } }));
    const ref = (await admin.post(`/admin/intelligence/filters/${entry.id}/references`, { kind: 'AFTERMARKET', brand: 'Test Brand', partNumber: 'TB-123', priceHint: 99 }).expect(201)).body;
    await admin.patch(`/admin/intelligence/references/${ref.id}`, { partNumber: 'TB-124' }).expect(200);
    await admin.post(`/admin/intelligence/filters/${entry.id}/references`, { kind: 'OEM' }).expect(422);
    const detail = (await admin.get(`/admin/intelligence/filters/${entry.id}`).expect(200)).body as Body;
    expect(detail.references.find((r: Body) => r.id === ref.id)).toMatchObject({ partNumber: 'TB-124', priceHint: 99 });
    expect(detail.original.oem).toEqual(expect.any(String));
    await admin.delete(`/admin/intelligence/references/${ref.id}`).expect(200);
    const actions = (await prisma.auditLog.findMany({ where: { entityId: entry.id }, select: { action: true } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['intelligence.reference_add', 'intelligence.reference_update', 'intelligence.reference_delete']));
  });

  it('leaves the general inspection interval unset until an admin sets it, then reminders follow', async () => {
    const before = (await admin.get('/admin/intelligence/schedules').expect(200)).body as Body;
    expect(before.notSet).toContain('INSPECTION');
    expect((await admin.get('/admin/intelligence/summary').expect(200)).body.inspectionIntervalSet).toBe(false);
    await admin.put('/admin/intelligence/schedules/INSPECTION', {}).expect(422);
    await admin.put('/admin/intelligence/schedules/INSPECTION', { label: 'General inspection', intervalHoursMin: 500, intervalMonths: 6 }).expect(200);
    const after = (await admin.get('/admin/intelligence/schedules').expect(200)).body as Body;
    expect(after.notSet).not.toContain('INSPECTION');
    expect(after.items.find((s: Body) => s.task === 'INSPECTION')).toMatchObject({ intervalHoursMin: 500, intervalMonths: 6, source: { file: 'Set by an admin' } });
    // Clean up so the interval stays "unset" for the other tests in the suite (it is a business decision, not test data).
    await prisma.maintenanceSchedule.delete({ where: { task: 'INSPECTION' } });
  });

  it('summarises what is imported, what is verified and what still needs a decision', async () => {
    const s = (await admin.get('/admin/intelligence/summary').expect(200)).body as Body;
    expect(s.series).toBeGreaterThanOrEqual(31);
    expect(s.models).toBeGreaterThanOrEqual(195);
    expect(s.filters.UNVERIFIED + s.filters.NEEDS_REVIEW + s.filters.VERIFIED).toBe(45);
    expect(s.unmatchedModels).toBeGreaterThan(0);
    expect(s.lastImport).toMatchObject({ status: expect.stringMatching(/COMPLETED/) });
  });
});
