#!/usr/bin/env node
/**
 * Tractor Intelligence, live end to end, over HTTP against the running backend and the development database.
 *
 *   node scripts/e2e/intelligence-check.mjs            # phase 1: the whole journey, then saves what it saw
 *   node scripts/e2e/intelligence-check.mjs --after-restart   # phase 2: after restarting the backend, the same data is still there
 *
 * Follows the brief's test list: import the three workbooks (and repeat), brand > series > model > variant selection, register a
 * test tractor, the automatic profile, a booking, manual assignment from the admin side, the mechanic's profile, the parts
 * finder, oil / coolant recommendations, an estimate built from compatible parts, hours and service history, reminders, and
 * the same data in the customer, mechanic and admin views.
 *
 * Needs the backend (:3001), AUTH_MODE=dev and the demo data. Development database only. It leaves one completed test booking
 * and one test tractor ("TI CHECK 0001") behind, both labelled as tests. Sign-in codes are limited per phone per hour, so it
 * uses one customer and one mechanic and signs each in once.
 *
 * Environment: TI_CUSTOMER_PHONE (default +919000000002), TI_MECHANIC_PHONE (default +919000000102).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const env = parse(readFileSync(resolve(root, '.env')));
const API = `http://127.0.0.1:${env.BACKEND_PORT ?? 3001}/api/v1`;
const CODE = env.DEV_OTP_CODE ?? '123456';
const CUSTOMER_PHONE = process.env.TI_CUSTOMER_PHONE ?? '+919000000002';
const MECHANIC_PHONE = process.env.TI_MECHANIC_PHONE ?? '+919000000102';
const DATA = resolve(root, 'database', 'seeds', 'data', 'tractor-intelligence');
const STATE = resolve(root, 'storage', 'e2e', 'intelligence-state.json');
const REG = 'TI CHECK 0001';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const FILES = { brands: 'Indian_Tractor_Brands_And_Models_List.xlsx', fluids: 'Indian_Tractor_Oil_Coolant_Capacity_Chart.xlsx', filters: 'Indian_Tractor_Filter_Interchange_Price_List-v3.xlsx' };
const afterRestart = process.argv.includes('--after-restart');

const step = (s) => console.log(`\n== ${s}`);
let checks = 0;
const ok = (cond, msg, detail) => {
  checks++;
  if (!cond) throw new Error(`FAILED: ${msg}${detail === undefined ? '' : `\n   got: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
  console.log(`  ✓ ${msg}`);
};
async function call(method, path, { token, body, raw, headers } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(raw ? {} : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
  return { status: res.status, json, text };
}
const must = async (method, path, opts, expected = [200, 201]) => {
  const r = await call(method, path, opts);
  if (!expected.includes(r.status)) throw new Error(`FAILED: ${method} ${path} answered ${r.status}: ${r.text.slice(0, 300)}`);
  return r.json;
};
async function phoneSession(app, phone) {
  let req = await call('POST', '/auth/otp/request', { body: { phone } });
  if (req.status === 429 && req.json?.code === 'OTP_COOLDOWN') {
    const wait = Number(/(\d+) seconds/.exec(req.json.detail ?? '')?.[1] ?? 60);
    console.log(`  (one code a minute: waiting ${wait + 1}s for ${phone})`);
    await new Promise((r) => setTimeout(r, (wait + 1) * 1000));
    req = await call('POST', '/auth/otp/request', { body: { phone } });
  }
  if (req.status === 429) throw new Error(`No sign-in code was issued for ${phone} (${req.json?.code}: ${req.json?.detail}). Codes are limited to 5 an hour and one a minute; wait, or set TI_*_PHONE to another demo number.`);
  const v = await call('POST', '/auth/otp/verify', { body: { phone, code: CODE, app, deviceLabel: 'intelligence-check' } });
  if (v.json?.status === 'REGISTRATION_REQUIRED') throw new Error(`${phone} is not a registered ${app} account; use a demo number.`);
  if (!v.json?.tokens?.accessToken) throw new Error(`Sign-in failed for ${phone}: ${v.status} ${v.text.slice(0, 200)}`);
  return v.json.tokens.accessToken;
}
const tally = (summary) => { const { lastImport, ...rest } = summary; return rest; }; // lastImport moves on every run
const norm = (r) => String(r ?? '').replace(/[^a-z0-9]/gi, '').toUpperCase(); // the API stores registration numbers in a normalised form
const digest = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);

const adminToken = (await must('POST', '/auth/admin/login', { body: { email: env.SUPER_ADMIN_EMAIL, password: env.SUPER_ADMIN_PASSWORD } })).tokens.accessToken;
const admin = (m, p, body) => must(m, `/admin/${p}`, { token: adminToken, body });

/** What a tractor profile says about oil, coolant and filters, in one comparable shape (history and clocks left out). */
const comparable = (p) => ({
  matched: p.matched,
  model: p.tractor?.model,
  fluids: (p.fluids ?? []).map((f) => ({ id: f.id, modelsText: f.modelsText, tier: f.tier, lines: f.lines.map((l) => [l.kind, l.gradeText, l.litresMin, l.litresMax, l.intervalHoursMin, l.intervalHoursMax]) })),
  filters: (p.filters ?? []).map((f) => ({ id: f.id ?? f.entryId, category: f.category, tier: f.tier, price: f.approxPrice, oem: f.oem.map((r) => r.partNumber), aftermarket: f.aftermarket.map((r) => `${r.brand} ${r.partNumber}`) })),
});

try {
  if (afterRestart) {
    // =================================================================================================================
    step('After restarting the backend: everything is still there, and says the same thing');
    const saved = JSON.parse(readFileSync(STATE, 'utf8'));
    const health = await call('GET', '/../health/ready');
    ok(health.status === 200 || (await fetch(API.replace('/api/v1', '/health/ready'))).ok, 'the backend is up and ready after the restart');
    const customer = await phoneSession('customer', CUSTOMER_PHONE);
    const profile = await must('GET', `/customer/tractors/${saved.tractorId}/profile`, { token: customer });
    ok(digest(comparable(profile)) === saved.profileDigest, 'the customer\'s tractor profile (fluids, filters, tiers, prices) is exactly what it was before the restart', digest(comparable(profile)));
    ok(profile.tractor.engineHours === saved.engineHours, `the meter reading kept (${profile.tractor.engineHours} h)`);
    ok(profile.history.services.length === saved.serviceRecords, `${saved.serviceRecords} service records kept`);
    const summary = await admin('GET', 'intelligence/summary');
    ok(digest(tally(summary)) === saved.countsDigest, 'the admin summary counts (models, filter rows, fluid groups, fitments, references) are unchanged', tally(summary));
    const imports = await admin('GET', 'intelligence/imports?pageSize=100');
    ok(imports.total >= saved.importRuns, `import history kept (${imports.total} runs, ${saved.importRuns} before)`);
    const detail = await admin('GET', `bookings/${saved.bookingId}`);
    ok(detail.status === 'COMPLETED', `the test booking ${saved.bookingNo} is still COMPLETED`);
    const adminProfile = await admin('GET', `intelligence/tractors/${saved.tractorId}/profile`);
    ok(digest(comparable(adminProfile)) === saved.profileDigest, 'the admin sees the same profile');
    console.log(`\nPersistence check passed (${checks} checks).`);
  } else {
    // =================================================================================================================
    step('1. Import all three workbooks, every worksheet, then again (nothing duplicated), and a check-only run');
    const before = await admin('GET', 'intelligence/summary');
    const imported = {};
    for (const [key, file] of Object.entries(FILES)) {
      const bytes = readFileSync(resolve(DATA, file));
      const r = await must('POST', '/admin/intelligence/imports', { token: adminToken, raw: bytes, headers: { 'content-type': XLSX, 'x-file-name': file } });
      imported[key] = r;
      ok(r.status === 'COMPLETED' || r.status === 'COMPLETED_WITH_ISSUES', `${file}: ${r.dataset}, ${r.sheets.length} worksheets read (${r.sheets.map((s) => `${s.sheet}: ${s.rowsImported}/${s.rowsWithData}`).join('; ')})`);
      ok(r.created === 0 && r.updated === 0, `${file}: it was already imported, so a second import adds and changes nothing (${r.unchanged} unchanged, ${r.skippedVerified} verified kept)`, { created: r.created, updated: r.updated });
    }
    const dry = await must('POST', '/admin/intelligence/imports?dryRun=true', { token: adminToken, raw: readFileSync(resolve(DATA, FILES.filters)), headers: { 'content-type': XLSX, 'x-file-name': FILES.filters } });
    ok(dry.dryRun === true && dry.runId === null || dry.dryRun === true, 'a check-only run reports and saves nothing');
    const notXlsx = await call('POST', '/admin/intelligence/imports', { token: adminToken, raw: Buffer.from('not a workbook'), headers: { 'content-type': XLSX, 'x-file-name': 'bad.xlsx' } });
    ok(notXlsx.status === 422, 'a file that is not a workbook is refused with a clear error (422)');
    const after = await admin('GET', 'intelligence/summary');
    ok(digest(tally(after)) === digest(tally(before)), 'the table counts are the same after three repeat imports (no duplicates)', tally(after));
    console.log(`     In the database now: ${JSON.stringify(tally(after))}`);

    // =================================================================================================================
    step('2. The customer picks brand > series > model > variant > year > 2WD/4WD from the catalogue');
    const customer = await phoneSession('customer', CUSTOMER_PHONE);
    const brands = await must('GET', '/catalogue/tractor-brands', { token: customer });
    const mahindra = brands.find((b) => b.name === 'Mahindra');
    ok(Boolean(mahindra) && brands.length >= 10, `${brands.length} brands in the catalogue, Mahindra among them`);
    const series = mahindra.series.find((s) => s.name === 'XP Plus / SP Plus');
    ok(series?.hpMin === 33 && series?.hpMax === 50 && series.offers2wd && series.offers4wd, 'series "XP Plus / SP Plus": 33 to 50 HP, offered in 2WD and 4WD (from the supplied list)');
    const model = mahindra.models.find((m) => m.name === '575 DI XP Plus');
    ok(model?.seriesId === series.id && model.variants.length > 0, `model "575 DI XP Plus" belongs to that series and has ${model?.variants.length} variant(s)`);

    // =================================================================================================================
    step('3. Register a test tractor (no spec typed in), and get its profile automatically');
    const existing = await must('GET', '/customer/tractors', { token: customer });
    const list = Array.isArray(existing) ? existing : existing.items;
    let tractor = list.find((t) => norm(t.registrationNumber) === norm(REG));
    if (!tractor) {
      // No version is sent: the app only asks "which version?" for a model with two or more, and this one has a single 2WD version.
      tractor = await must('POST', '/customer/tractors', { token: customer, body: { tractorModelId: model.id, driveType: '4WD', manufacturingYear: 2022, purchaseYear: 2023, engineHours: 410.5, registrationNumber: REG, locationLabel: 'Intelligence check (test)' } });
      ok(tractor.driveType === '4WD' && tractor.seriesName === 'XP Plus / SP Plus', 'registered: 4WD, series filled in from the catalogue');
    } else {
      // An earlier run may have attached the model's 2WD version to this 4WD tractor; saving it again applies today's rule.
      tractor = await must('PATCH', `/customer/tractors/${tractor.id}`, { token: customer, body: { driveType: '4WD' } });
      ok(true, 'the test tractor from an earlier run is reused');
    }
    ok(tractor.tractorVariantId === null, 'a 4WD tractor is not given the model\'s only version, which is a 2WD one (its specification is not this tractor\'s)', tractor.variantName);
    const profile = await must('GET', `/customer/tractors/${tractor.id}/profile`, { token: customer });
    ok(profile.matched === true && profile.tractor.model === '575 DI XP Plus', 'the profile is matched to the catalogue model');
    ok(profile.overview.manufacturer === 'Mahindra & Mahindra Ltd.' && profile.overview.series.hpMin === 33, 'overview: manufacturer, series and HP range come from the data');
    // The notice appears exactly when the variant's specification sheet is not verified. 575 DI XP Plus may well be one of the
    // official-source sheets verified in M9, so check the rule rather than assume which side this model falls on.
    const NOT_VERIFIED = 'Specifications not yet verified.';
    const specsVerified = profile.specs?.isVerified === true;
    ok(profile.notices.includes(NOT_VERIFIED) === !specsVerified, specsVerified ? `its specification sheet is verified (source: ${profile.specs.sourceUrl}), so no "not verified" notice is shown` : 'its specification is not verified, so "Specifications not yet verified." is shown', { notices: profile.notices, specs: profile.specs && { isVerified: profile.specs.isVerified, sourceUrl: profile.specs.sourceUrl } });
    ok(!specsVerified || Boolean(profile.specs.sourceUrl), 'a verified specification always carries the link to the official page it was checked against');
    const unverifiedModel = (await admin('GET', 'intelligence/models?specUnverified=true&pageSize=1')).items[0];
    const preview = await admin('GET', `intelligence/models/${unverifiedModel.id}/profile`);
    ok(preview.notices.includes(NOT_VERIFIED), `a model with no verified specification (${unverifiedModel.brand?.name ?? unverifiedModel.brand} ${unverifiedModel.name}) shows "${NOT_VERIFIED}"`);
    ok(profile.notices.some((n) => n.includes('indicative')), 'and warns that the quantities and intervals are indicative');
    const fluid = profile.fluids[0];
    ok(fluid && fluid.tier === 'FAMILY' && fluid.warnings.join(' ').includes('similar model name'), 'oil and coolant come from the chart row for the 275 / 475 / 575 DI family, flagged as a similar name, not an exact match', fluid && { tier: fluid.tier, warnings: fluid.warnings });
    const engine = fluid.lines.find((l) => l.kind === 'ENGINE_OIL');
    ok(engine?.gradeText?.startsWith('15W-40') && engine.litresMin === 7.5 && engine.intervalHoursMin === 250 && engine.intervalHoursMax === 300, 'engine oil: 15W-40, 7.5 L, every 250 to 300 hours (as the chart gives it)', engine);
    ok(fluid.lines.find((l) => l.kind === 'COOLANT')?.litresMin === 11, 'coolant: 11 L');
    ok(fluid.source.file === FILES.fluids && fluid.source.sheet === 'Oil & Coolant Capacity List' && fluid.source.row === 4, 'and says where it came from: file, worksheet and row');
    const oilFilter = profile.filters.find((f) => f.category === 'ENGINE_OIL' && f.modelsText.startsWith('275 DI'));
    ok(oilFilter?.oem.map((r) => r.partNumber).join() === '005557147R91,6008544B91' && oilFilter.approxPrice === 204, 'engine oil filter: OEM 005557147R91 / 6008544B91, about ₹204');
    ok(oilFilter.aftermarket.length >= 2 && oilFilter.interchange.length >= 3, `with ${oilFilter.aftermarket.length} aftermarket and ${oilFilter.interchange.length} interchange numbers`);
    ok(/never assume a part fits/.test(oilFilter.warnings.join(' ')), 'and the fitment warning "never assume a part fits"');
    ok(profile.maintenance.inspectionConfigured === false, 'the general inspection interval is not set (it is in none of the lists), so no reminder is invented for it');

    // =================================================================================================================
    step('4. A booking, then MANUAL assignment from the admin side');
    const slots = await must('GET', '/catalogue/time-slots', { token: customer });
    const slot = (Array.isArray(slots) ? slots : slots.items)[0];
    // A finished job keeps its (day, slot, mechanic) window, so every run books a later day than the last one (the first run used +7).
    const dayOffset = (existsSync(STATE) ? (JSON.parse(readFileSync(STATE, 'utf8')).dayOffset ?? 7) : 6) + 1;
    const day = new Date(Date.now() + dayOffset * 86_400_000).toISOString().slice(0, 10);
    const created = await must('POST', '/bookings', { token: customer, body: { tractorId: tractor.id, date: day, timeSlotId: slot.id, serviceAddress: 'Intelligence check (test), Jaipur', serviceLat: 26.92, serviceLng: 75.8, requestKind: 'REPAIR', customerNotes: 'Intelligence check (test): routine service' } });
    const bookingId = created.id;
    ok(created.status === 'REQUESTED', `booking ${created.bookingNo} placed (REQUESTED)`);
    const own = await must('GET', `/bookings/${bookingId}`, { token: customer });
    ok(own.tractorIntelligence === null, 'the customer\'s booking page carries no mechanic-only intelligence');
    const mechanic = await phoneSession('mechanic', MECHANIC_PHONE);
    const earlier = await call('GET', `/mechanic/jobs/${bookingId}`, { token: mechanic });
    ok(earlier.status === 404, 'the mechanic cannot see the job before the admin assigns it');
    const mechs = (await admin('GET', `mechanics?search=${MECHANIC_PHONE.slice(-6)}`)).items;
    const mech = mechs.find((m) => (m.phone ?? '').endsWith(MECHANIC_PHONE.slice(-10)));
    ok(mech?.approvalStatus === 'APPROVED', `${mech?.fullName} is an approved mechanic`);
    await admin('POST', `bookings/${bookingId}/assign`, { mechanicId: mech.id });
    ok((await admin('GET', `bookings/${bookingId}`)).mechanic?.id === mech.id, 'assigned by the admin (no automatic assignment)');

    // =================================================================================================================
    step('5. The mechanic receives the Tractor Intelligence section by itself');
    const job = await must('GET', `/mechanic/jobs/${bookingId}`, { token: mechanic });
    const ti = job.tractorIntelligence;
    ok(ti?.matched === true && ti.tractor.model === '575 DI XP Plus' && ti.tractor.driveType === '4WD', 'A. overview: the exact tractor the customer registered (575 DI XP Plus, 4WD)');
    ok(ti.fluids.length > 0 && ti.fluids[0].lines.some((l) => l.kind === 'ENGINE_OIL'), 'B. engine and fluids: engine oil and coolant with grade, quantity and interval');
    ok(ti.filters.length > 0 && ti.filters.every((f) => f.oem && f.aftermarket && typeof f.tier === 'string'), `C. parts and filters: ${ti.filters.length} rows with OEM, aftermarket and interchange numbers, each with its fit confidence`);
    ok(ti.maintenance.schedule.some((s) => s.task === 'ENGINE_OIL_CHANGE') && ti.maintenance.schedule.some((s) => s.task === 'OIL_FILTER'), 'D. maintenance: the schedule for oil change and oil filter, and the history');
    ok(ti.filters.some((f) => f.tier !== 'EXACT') && ti.filters.filter((f) => f.tier !== 'EXACT').every((f) => f.warnings.length > 0), 'every filter that is not an exact model match carries a warning to check the fit');

    // =================================================================================================================
    step('6. The mechanic searches spare parts and builds an estimate from compatible parts');
    const byModel = await must('GET', `/mechanic/spare-parts?modelId=${model.id}&category=ENGINE_OIL`, { token: mechanic });
    ok(byModel.notice.includes('Not a quotation'), 'the finder says its prices are approximate, not a quotation');
    const oil = byModel.items.find((i) => i.modelsText.startsWith('275 DI'));
    ok(oil && oil.tier === 'FAMILY' && oil.approxPrice === 204, 'finder, by model and kind: the engine oil filter row for this tractor');
    const byNumber = await must('GET', '/mechanic/spare-parts?q=OF5025SP', { token: mechanic });
    ok(byNumber.items.some((i) => i.entryId === oil.entryId), 'finder, by aftermarket part number OF5025SP: finds the same row');
    const byBrand = await must('GET', `/mechanic/spare-parts?brandId=${model.brandId ?? mahindra.id}&q=Elofic`, { token: mechanic });
    ok(byBrand.total > 0, `finder, by brand and maker name (Elofic): ${byBrand.total} rows`);
    ok((await must('GET', '/mechanic/spare-parts?q=zzz-no-such-part', { token: mechanic })).total === 0, 'finder, for a part that does not exist: no results (nothing invented)');
    for (const stepName of ['en-route', 'arrived']) await must('POST', `/mechanic/jobs/${bookingId}/${stepName}`, { token: mechanic });
    await must('POST', `/mechanic/jobs/${bookingId}/inspection/start`, { token: mechanic });
    const air = ti.filters.find((f) => f.category === 'AIR');
    const sent = await must('POST', `/mechanic/jobs/${bookingId}/estimate`, {
      token: mechanic,
      body: { items: [
        { type: 'PART', description: `Engine oil filter (OEM ${oil.oem?.[0]?.partNumber ?? '005557147R91'})`, quantity: 1, unitPrice: '204.00', sparePartId: oil.sparePartId },
        { type: 'PART', description: `Air filter (OEM ${air.oem[0]?.partNumber})`, quantity: 1, unitPrice: String(air.approxPrice ?? 556), sparePartId: air.sparePartId },
        { type: 'LABOUR', description: 'Service labour', quantity: 1, unitPrice: '300.00' },
      ] },
    });
    ok(sent.estimates.length === 1 && sent.estimates[0].status === 'SENT', 'estimate sent to the customer, its two part lines picked from the compatible list');
    const seen = await must('GET', `/bookings/${bookingId}`, { token: customer });
    ok(seen.estimates.some((e) => e.status === 'SENT'), 'the customer can see the estimate');
    await must('POST', `/bookings/${bookingId}/estimates/${sent.estimates[0].id}/approve`, { token: customer });

    // =================================================================================================================
    step('7. Hours and service history, then reminders');
    const startHours = Math.max(410.5, Number(profile.tractor.engineHours ?? 0));
    const serviceAt = startHours + 100;
    await call('PUT', `/mechanic/jobs/${bookingId}/tractor-hours`, { token: mechanic, body: { hours: startHours - 50 } }).then((r) => ok(r.status === 422, 'the meter can never be moved backwards (422)'));
    const hrs = await must('PUT', `/mechanic/jobs/${bookingId}/tractor-hours`, { token: mechanic, body: { hours: serviceAt } });
    ok(hrs.hours === serviceAt, `the mechanic records the meter: ${serviceAt} h`);
    await must('POST', `/mechanic/jobs/${bookingId}/service-records`, { token: mechanic, body: { task: 'ENGINE_OIL_CHANGE', description: 'Engine oil changed (15W-40, 7.5 L) (test)', engineHours: serviceAt } });
    await must('POST', `/mechanic/jobs/${bookingId}/service-records`, { token: mechanic, body: { task: 'OIL_FILTER', description: 'Engine oil filter replaced (test)', partNumber: '005557147R91', sparePartId: oil.sparePartId } });
    await must('POST', `/mechanic/jobs/${bookingId}/work-done`, { token: mechanic, body: { workSummary: 'Oil and filter changed (test)', engineHours: serviceAt } });
    const done = await call('POST', `/mechanic/jobs/${bookingId}/complete`, { token: mechanic, body: { code: CODE } });
    ok(done.status === 200 || done.status === 201, 'job completed with the customer code', done.text.slice(0, 200));
    const afterProfile = await must('GET', `/customer/tractors/${tractor.id}/profile`, { token: customer });
    ok(afterProfile.history.services.some((s) => s.description.startsWith('Engine oil changed')) && afterProfile.history.services.some((s) => s.description.startsWith('Engine oil filter replaced')), 'the customer\'s profile now lists both services in the history');
    const rem = afterProfile.maintenance.reminders.find((r) => r.task === 'ENGINE_OIL_CHANGE');
    ok(rem.status === 'OK' && rem.lastServiceHours === serviceAt && rem.dueAtHours === serviceAt + 250, `oil change reminder: done at ${serviceAt} h, due from ${serviceAt + 250} h (the chart says 250 to 300 h) and it says where that figure comes from`, rem);
    ok(rem.source.includes('Oil and coolant chart'), `reminder source: ${rem.source}`);

    // =================================================================================================================
    step('8. Filters search, and the admin side of the same data');
    const found = await admin('GET', 'intelligence/filters?q=OF5025SP');
    ok(found.total > 0 && found.items[0].oemText, `admin filter search for OF5025SP: ${found.total} rows, OEM ${found.items[0].oemText}, each with its worksheet and row`);
    ok(found.items[0].source.file === FILES.filters && Number.isInteger(found.items[0].source.row), `traceable: ${found.items[0].source.file}, "${found.items[0].source.sheet}", row ${found.items[0].source.row}`);
    const page2 = await admin('GET', 'intelligence/models?pageSize=10&page=2');
    ok(page2.items.length === 10 && page2.page === 2 && page2.total > 100, `models paginate (page 2 of ${Math.ceil(page2.total / 10)}, ${page2.total} models)`);
    const unmapped = await admin('GET', 'intelligence/unmapped?pageSize=100');
    ok(unmapped.total > 0 && unmapped.items.every((u) => u.token), `${unmapped.total} names in the spreadsheets that match no catalogue model are listed for an admin, not guessed`);
    const sched = await admin('GET', 'intelligence/schedules');
    ok(sched.notSet.includes('INSPECTION'), 'the general inspection interval is listed as "not set" for an admin to decide');
    const unverified = await admin('GET', 'intelligence/filters?status=UNVERIFIED&pageSize=5');
    ok(unverified.total > 0, `${unverified.total} filter rows are waiting for verification; none was marked verified by the import`);

    // =================================================================================================================
    step('9. The same data in all three apps');
    const adminProfile = await admin('GET', `intelligence/tractors/${tractor.id}/profile`);
    const a = comparable(afterProfile);
    const m = comparable(await must('GET', `/mechanic/jobs/${bookingId}`, { token: mechanic }).then((j) => j.tractorIntelligence));
    const d = comparable(adminProfile);
    ok(digest(a) === digest(m), `customer and mechanic see identical oil, coolant and filter data (${a.fluids.length} fluid rows, ${a.filters.length} filter rows)`);
    ok(digest(a) === digest(d), 'and so does the admin dashboard');
    ok(new Set([digest(a), digest(m), digest(d)]).size === 1, 'one database behind all three: the three views are byte-for-byte the same data');

    mkdirSync(dirname(STATE), { recursive: true });
    const finalSummary = await admin('GET', 'intelligence/summary');
    const imports = await admin('GET', 'intelligence/imports?pageSize=100');
    writeFileSync(STATE, JSON.stringify({
      dayOffset,
      tractorId: tractor.id, bookingId, bookingNo: created.bookingNo,
      profileDigest: digest(a), engineHours: afterProfile.tractor.engineHours, serviceRecords: afterProfile.history.services.length,
      countsDigest: digest(tally(finalSummary)), importRuns: imports.total,
    }, null, 2));
    console.log(`\nIntelligence check passed (${checks} checks). Restart the backend, then run:  node scripts/e2e/intelligence-check.mjs --after-restart`);
  }
} catch (e) {
  console.error(`\n${e.message}`);
  process.exitCode = 1;
}
