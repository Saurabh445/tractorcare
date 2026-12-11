import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createAdminAndLogin, DEV_CODE, installSettings } from './support/auth-helpers.js';
import { as, bookingBody, createCustomer, createMechanic, createWorld, northBy, randomPoint, type Api, type TestCustomer, type TestMechanic, type World } from './support/domain-helpers.js';
import { createTestApp } from './support/test-app.js';

/**
 * Inspection, the mechanic's estimate, and the customer's answer. An estimate is a quotation, so what the customer
 * approved is exactly what is invoiced; a declined one is revised, never edited.
 */
let app: INestApplication;
let prisma: PrismaService;
let restoreSettings: () => Promise<void>;
let admin: Api;

beforeAll(async () => {
  app = await createTestApp();
  prisma = app.get(PrismaService);
  restoreSettings = await installSettings(prisma);
  admin = as(app, (await createAdminAndLogin(app, { role: 'SUPER_ADMIN' })).tokens.accessToken);
});
afterAll(async () => {
  await restoreSettings();
  await app.close();
});

type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const stage = (body: Body, key: string) => (body.tracker.stages as { key: string; state: string; at: string | null }[]).find((s) => s.key === key)!;
const stateOf = (body: Body, key: string) => stage(body, key).state;

const LABOUR = { type: 'LABOUR', description: 'Clutch overhaul', quantity: 2, unitPrice: '300.00' } as const;
const PART = { type: 'PART', description: 'Clutch plate', quantity: 1, unitPrice: '1850.00' } as const;

interface Scene {
  world: World;
  customer: TestCustomer;
  mechanic: TestMechanic;
  site: ReturnType<typeof randomPoint>;
  id: string;
}

/** A booking with a mechanic who has arrived. `priced` books a catalogue service (agreed price); otherwise it is an unpriced repair. */
async function arrived(priced: boolean): Promise<Scene> {
  const world = await createWorld(prisma);
  const customer = await createCustomer(app, prisma, world);
  const site = randomPoint();
  const mechanic = await createMechanic(app, prisma, world, { at: northBy(site, 2) });
  const body = priced
    ? bookingBody(world, customer, { at: site })
    : { tractorId: customer.tractorId, date: bookingBody(world, customer, { at: site }).date, timeSlotId: world.slotId, serviceAddress: 'E2E farm road', serviceLat: site.lat, serviceLng: site.lng, requestKind: 'REPAIR', customerNotes: 'Clutch slips under load' };
  const id = (await customer.api.post('/bookings', body).expect(201)).body.id as string;
  await admin.post(`/admin/bookings/${id}/assign`, { mechanicId: mechanic.mechanicId }).expect(200);
  for (const step of ['en-route', 'arrived']) await mechanic.api.post(`/mechanic/jobs/${id}/${step}`).expect(200);
  return { world, customer, mechanic, site, id };
}

const sendEstimate = (s: Scene, items: object[] = [LABOUR, PART], extra: object = {}) => s.mechanic.api.post(`/mechanic/jobs/${s.id}/estimate`, { items, ...extra });
const latestEstimate = async (s: Scene) => ((await s.customer.api.get(`/bookings/${s.id}`).expect(200)).body.estimates as Body[]).at(-1)!;
const finish = async (s: Scene) => {
  await s.mechanic.api.post(`/mechanic/jobs/${s.id}/work-done`, { workSummary: 'Done' }).expect(200);
  return s.mechanic.api.post(`/mechanic/jobs/${s.id}/complete`, { code: DEV_CODE }).expect(200);
};

describe('inspecting and sending an estimate for an unpriced repair', () => {
  it('goes arrived > inspecting > waiting for the customer > in progress, and the tracker follows every step', async () => {
    const s = await arrived(false);
    const first = (await s.customer.api.get(`/bookings/${s.id}`).expect(200)).body;
    expect(first.tracker.stages).toHaveLength(14);
    expect(stateOf(first, 'reached')).toBe('done');
    expect(first.tracker.currentKey).toBe('inspection');

    const inspecting = (await s.mechanic.api.post(`/mechanic/jobs/${s.id}/inspection/start`).expect(200)).body;
    expect(inspecting.status).toBe('INSPECTING');
    expect(inspecting.job.inspectionStartedAt).toEqual(expect.any(String));
    expect(stateOf(inspecting, 'inspection')).toBe('done');

    const saved = await s.mechanic.api.put(`/mechanic/jobs/${s.id}/inspection`, { summary: 'Clutch plate worn through, pressure plate fine', faultyComponents: [{ component: 'Clutch plate', note: 'Worn to the rivets' }, { component: 'Release bearing' }] }).expect(200);
    expect(saved.body.job).toMatchObject({ inspectionSummary: 'Clutch plate worn through, pressure plate fine', faultyComponents: [{ component: 'Clutch plate', note: 'Worn to the rivets' }, { component: 'Release bearing', note: null }] });

    const sent = (await sendEstimate(s, [LABOUR, PART], { notes: 'Genuine plate, 6 month warranty' }).expect(200)).body;
    expect(sent.status).toBe('AWAITING_APPROVAL');
    expect(sent.estimates).toEqual([
      expect.objectContaining({
        kind: 'CUSTOM',
        status: 'SENT',
        revisionNo: 1,
        notes: 'Genuine plate, 6 month warranty',
        subtotal: '2450.00',
        taxTotal: '0.00', // no labour tax rate is set, and parts carry none
        grandTotal: '2450.00',
      }),
    ]);
    expect(sent.estimates[0].lines).toEqual([
      expect.objectContaining({ lineNo: 1, itemType: 'LABOUR', quantity: '2', unitPrice: '300.00', lineTotal: '600.00' }),
      expect.objectContaining({ lineNo: 2, itemType: 'PART', description: 'Clutch plate', lineTotal: '1850.00' }),
    ]);

    // The customer and the admin see the same estimate and the same tracker.
    const asCustomer = (await s.customer.api.get(`/bookings/${s.id}`).expect(200)).body;
    const asAdmin = (await admin.get(`/admin/bookings/${s.id}`).expect(200)).body;
    expect(asCustomer.estimates[0].id).toBe(asAdmin.estimates[0].id);
    expect(asCustomer.tracker).toEqual(asAdmin.tracker);
    expect(asCustomer.tracker.currentKey).toBe('approval');
    expect(stateOf(asCustomer, 'estimate')).toBe('done');

    const approved = (await s.customer.api.post(`/bookings/${s.id}/estimates/${asCustomer.estimates[0].id}/approve`, {}).expect(200)).body;
    expect(approved.status).toBe('IN_PROGRESS');
    expect(approved.estimates[0]).toMatchObject({ status: 'APPROVED', decidedAt: expect.any(String) });
    expect(approved.job.startedAt).toEqual(expect.any(String));
    expect(approved.tracker.currentKey).toBe('in_progress');
    expect(stateOf(approved, 'approval')).toBe('done');

    // What the customer approved is what is invoiced, with the platform's share worked out from it.
    const done = (await finish(s)).body;
    expect(done.status).toBe('COMPLETED');
    expect(done.invoice).toMatchObject({ grandTotal: '2450.00' });
    expect((done.invoice.lines as Body[]).map((l) => l.description)).toEqual(['Clutch overhaul', 'Clutch plate']);
    const commission = await prisma.commission.findFirstOrThrow({ where: { bookingId: s.id } });
    expect(commission.baseAmount.toFixed(2)).toBe('600.00'); // commission is charged on service and labour only, not on parts
  });

  it('adds the labour tax rate the owner configured, and never tax on parts', async () => {
    await prisma.platformSetting.create({ data: { key: 'estimate.labour_tax_percent', value: 18, description: 'e2e', isProvisional: true } });
    try {
      const s = await arrived(false);
      await s.mechanic.api.post(`/mechanic/jobs/${s.id}/inspection/start`).expect(200);
      const sent = (await sendEstimate(s).expect(200)).body;
      expect(sent.estimates[0]).toMatchObject({ subtotal: '2450.00', taxTotal: '108.00', grandTotal: '2558.00' }); // 18% of the 600.00 labour only
      expect(sent.estimates[0].lines.map((l: Body) => l.taxAmount)).toEqual(['108.00', '0.00']);
    } finally {
      await prisma.platformSetting.delete({ where: { key: 'estimate.labour_tax_percent' } });
    }
  });

  it('records a declined estimate with the reason, lets the mechanic send a revision, and retires the old one', async () => {
    const s = await arrived(false);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/inspection/start`).expect(200);
    await sendEstimate(s).expect(200);
    const first = await latestEstimate(s);

    const declined = (await s.customer.api.post(`/bookings/${s.id}/estimates/${first.id}/reject`, { reason: 'Too expensive, please use a cheaper plate' }).expect(200)).body;
    expect(declined.status).toBe('INSPECTING'); // no work was started, so it goes back to the inspection
    expect(declined.estimates[0]).toMatchObject({ status: 'REJECTED', decisionNote: 'Too expensive, please use a cheaper plate' });
    expect(declined.tracker.currentKey).toBe('estimate'); // the mechanic owes a revised estimate
    expect(declined.job.startedAt).toBeNull();
    // The mechanic cannot start work on a job nobody has agreed a price for.
    expect((await s.mechanic.api.post(`/mechanic/jobs/${s.id}/start`).expect(409)).body.code).toBe('ESTIMATE_REQUIRED');

    const revised = (await sendEstimate(s, [LABOUR, { ...PART, description: 'Clutch plate, economy', unitPrice: '1200.00' }]).expect(200)).body;
    expect(revised.estimates.map((e: Body) => [e.revisionNo, e.status])).toEqual([[1, 'SUPERSEDED'], [2, 'SENT']]);
    const rows = await prisma.quotation.findMany({ where: { bookingId: s.id, kind: 'CUSTOM' }, orderBy: { revisionNo: 'asc' } });
    expect(rows[1]!.parentId).toBe(rows[0]!.id);
    expect(rows[1]!.threadId).toBe(rows[0]!.threadId);

    await s.customer.api.post(`/bookings/${s.id}/estimates/${revised.estimates[1].id}/approve`, {}).expect(200);
    const done = (await finish(s)).body;
    expect(done.invoice.grandTotal).toBe('1800.00'); // only the approved revision is billed: 600 + 1200
  });
});

describe('extra work on a job that already has an agreed price', () => {
  it('is billed on top of the agreed price only when the customer approves it', async () => {
    const s = await arrived(true);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/start`).expect(200);
    const sent = (await sendEstimate(s, [{ type: 'PART', description: 'Oil seal kit', quantity: 1, unitPrice: '300.00' }, { type: 'OTHER', description: 'Disposal of old oil', quantity: 1, unitPrice: '50.00' }]).expect(200)).body;
    expect(sent.status).toBe('AWAITING_APPROVAL');
    expect(sent.estimates[0]).toMatchObject({ kind: 'ADDITIONAL_WORK', grandTotal: '350.00' });
    expect(sent.quote.grandTotal).toBe('1416.00'); // the agreed price is untouched by the estimate

    const approved = (await s.customer.api.post(`/bookings/${s.id}/estimates/${sent.estimates[0].id}/approve`, {}).expect(200)).body;
    expect(approved.status).toBe('IN_PROGRESS');
    const done = (await finish(s)).body;
    expect(done.invoice.grandTotal).toBe('1766.00'); // 1416.00 agreed + 350.00 approved extra
  });

  it('goes back to the agreed work, not to the inspection, when the extra is declined', async () => {
    const s = await arrived(true);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/start`).expect(200);
    await sendEstimate(s, [{ type: 'LABOUR', description: 'Extra cleaning', quantity: 1, unitPrice: '500.00' }]).expect(200);
    const extra = await latestEstimate(s);
    const declined = (await s.customer.api.post(`/bookings/${s.id}/estimates/${extra.id}/reject`, { reason: 'Not needed' }).expect(200)).body;
    expect(declined.status).toBe('IN_PROGRESS');
    const done = (await finish(s)).body;
    expect(done.invoice.grandTotal).toBe('1416.00'); // the declined extra is not billed
  });

  it('lets a priced service be inspected and then started with no estimate at all', async () => {
    const s = await arrived(true);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/inspection/start`).expect(200);
    const started = (await s.mechanic.api.post(`/mechanic/jobs/${s.id}/start`).expect(200)).body;
    expect(started.status).toBe('IN_PROGRESS');
    expect(stateOf(started, 'estimate')).toBe('skipped');
    expect(stateOf(started, 'approval')).toBe('skipped');
    expect((await finish(s)).body.invoice.grandTotal).toBe('1416.00');
  });

  it('keeps the job paused until both a waiting part and a waiting estimate have been answered', async () => {
    const s = await arrived(true);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/start`).expect(200);
    await sendEstimate(s, [{ type: 'LABOUR', description: 'Bleed fuel line', quantity: 1, unitPrice: '150.00' }]).expect(200);
    // The mechanic can still propose a part while the customer is deciding on the estimate.
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/parts`, { name: 'Fuel filter', quantity: 1, unitPrice: '180.00' }).expect(200);
    const view = (await s.customer.api.get(`/bookings/${s.id}`).expect(200)).body;

    const afterPart = (await s.customer.api.post(`/bookings/${s.id}/parts/${view.parts[0].id}/approve`).expect(200)).body;
    expect(afterPart.status).toBe('AWAITING_APPROVAL'); // the estimate is still waiting
    const afterEstimate = (await s.customer.api.post(`/bookings/${s.id}/estimates/${view.estimates[0].id}/approve`, {}).expect(200)).body;
    expect(afterEstimate.status).toBe('IN_PROGRESS');
  });
});

describe('the rules', () => {
  it('only allows an estimate while inspecting or working, one at a time', async () => {
    const s = await arrived(false);
    expect((await sendEstimate(s).expect(409)).body.code).toBe('ESTIMATE_NOT_ALLOWED_NOW'); // arrived, not yet inspecting
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/inspection/start`).expect(200);
    await sendEstimate(s).expect(200);
    expect((await sendEstimate(s).expect(409)).body.code).toBe('ESTIMATE_NOT_ALLOWED_NOW'); // now waiting for the customer
  });

  it('refuses to start a second estimate while one is waiting, even from work in progress', async () => {
    const s = await arrived(true);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/start`).expect(200);
    await sendEstimate(s, [{ type: 'LABOUR', description: 'First extra', quantity: 1, unitPrice: '100.00' }]).expect(200);
    await prisma.booking.update({ where: { id: s.id }, data: { status: 'IN_PROGRESS' } }); // force the status back to prove the estimate check itself
    expect((await sendEstimate(s, [{ type: 'LABOUR', description: 'Second extra', quantity: 1, unitPrice: '100.00' }]).expect(409)).body.code).toBe('ESTIMATE_ALREADY_WAITING');
  });

  it('validates the lines', async () => {
    const s = await arrived(false);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/inspection/start`).expect(200);
    await sendEstimate(s, []).expect(400);
    await sendEstimate(s, [{ type: 'LABOUR', description: 'x', quantity: 1, unitPrice: '10.00' }]).expect(400); // description too short
    await sendEstimate(s, [{ type: 'LABOUR', description: 'Labour', quantity: 0, unitPrice: '10.00' }]).expect(400);
    await sendEstimate(s, [{ type: 'LABOUR', description: 'Labour', quantity: 1, unitPrice: '-5.00' }]).expect(400);
    await sendEstimate(s, [{ type: 'WIZARDRY', description: 'Magic', quantity: 1, unitPrice: '10.00' }]).expect(400);
    expect((await sendEstimate(s, [{ type: 'LABOUR', description: 'Free work', quantity: 1, unitPrice: '0.00' }]).expect(422)).body.code).toBe('ESTIMATE_EMPTY');
    expect((await sendEstimate(s, [{ type: 'LABOUR', description: 'Labour', quantity: 1, unitPrice: '10.00', sparePartId: '01a24ed8-0076-77a8-bab2-7dd77f3dbb99' }]).expect(422)).body.code).toBe('ESTIMATE_BAD_LINE');
    expect((await sendEstimate(s, [{ type: 'PART', description: 'Ghost part', quantity: 1, unitPrice: '10.00', sparePartId: '01a24ed8-0076-77a8-bab2-7dd77f3dbb99' }]).expect(422)).body.code).toBe('ESTIMATE_BAD_LINE');
    expect(await prisma.quotation.count({ where: { bookingId: s.id } })).toBe(0); // nothing half-created
  });

  it('lets only the job\'s own mechanic write it, and only its own customer answer it', async () => {
    const s = await arrived(false);
    const stranger = await createMechanic(app, prisma, s.world, { at: northBy(s.site, 3) });
    const otherCustomer = await createCustomer(app, prisma, s.world);
    await stranger.api.post(`/mechanic/jobs/${s.id}/inspection/start`).expect(404);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/inspection/start`).expect(200);
    await stranger.api.post(`/mechanic/jobs/${s.id}/estimate`, { items: [LABOUR] }).expect(404);
    await s.customer.api.post(`/mechanic/jobs/${s.id}/estimate`, { items: [LABOUR] }).expect(403);
    await sendEstimate(s).expect(200);
    const estimate = await latestEstimate(s);

    await otherCustomer.api.post(`/bookings/${s.id}/estimates/${estimate.id}/approve`, {}).expect(404);
    await s.mechanic.api.post(`/bookings/${s.id}/estimates/${estimate.id}/approve`, {}).expect(403); // a mechanic cannot approve their own estimate
    await admin.post(`/bookings/${s.id}/estimates/${estimate.id}/approve`, {}).expect(403);
    expect((await admin.get(`/admin/bookings/${s.id}`).expect(200)).body.status).toBe('AWAITING_APPROVAL'); // nothing moved
  });

  it('answers once: a second approve or reject is refused', async () => {
    const s = await arrived(false);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/inspection/start`).expect(200);
    await sendEstimate(s).expect(200);
    const estimate = await latestEstimate(s);
    await s.customer.api.post(`/bookings/${s.id}/estimates/${estimate.id}/approve`, {}).expect(200);
    expect((await s.customer.api.post(`/bookings/${s.id}/estimates/${estimate.id}/approve`, {}).expect(409)).body.code).toBe('ESTIMATE_ALREADY_DECIDED');
    expect((await s.customer.api.post(`/bookings/${s.id}/estimates/${estimate.id}/reject`, {}).expect(409)).body.code).toBe('ESTIMATE_ALREADY_DECIDED');
  });

  it('freezes a sent estimate in the database: its lines cannot be edited afterwards', async () => {
    const s = await arrived(false);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/inspection/start`).expect(200);
    await sendEstimate(s).expect(200);
    const estimate = await latestEstimate(s);
    await expect(prisma.quotationItem.updateMany({ where: { quotationId: estimate.id }, data: { unitPrice: '1.00' } })).rejects.toThrow();
    await expect(prisma.quotationItem.deleteMany({ where: { quotationId: estimate.id } })).rejects.toThrow();
    await expect(prisma.quotation.update({ where: { id: estimate.id }, data: { grandTotal: '1.00' } })).rejects.toThrow();
    // and nothing changed
    expect((await latestEstimate(s)).grandTotal).toBe('2450.00');
    expect(await prisma.quotationItem.count({ where: { quotationId: estimate.id } })).toBe(2);
  });

  it('records the customer\'s decision (who, when) with the quotation', async () => {
    const s = await arrived(false);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/inspection/start`).expect(200);
    await sendEstimate(s).expect(200);
    const estimate = await latestEstimate(s);
    await s.customer.api.post(`/bookings/${s.id}/estimates/${estimate.id}/approve`, { reason: 'Go ahead' }).expect(200);
    const row = await prisma.quotation.findUniqueOrThrow({ where: { id: estimate.id } });
    expect(row).toMatchObject({ status: 'APPROVED', decidedById: s.customer.userId, decisionNote: 'Go ahead' });
    expect(row.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await prisma.auditLog.count({ where: { entityId: estimate.id, action: 'job.estimate_approve' } })).toBe(1);
  });
});

describe('progress notes and findings', () => {
  it('shows the customer and the admin what the mechanic reports while the work goes on', async () => {
    const s = await arrived(true);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/progress`, { note: 'Too early to report' }).expect(409); // arrived: not inspecting or working yet
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/start`).expect(200);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/progress`, { note: 'Old oil drained' }).expect(200);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/progress`, { note: 'New filter fitted' }).expect(200);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/progress`, { note: 'x' }).expect(400);

    for (const body of [(await s.customer.api.get(`/bookings/${s.id}`).expect(200)).body, (await admin.get(`/admin/bookings/${s.id}`).expect(200)).body]) {
      expect((body.job.progress as Body[]).map((p) => p.note)).toEqual(['Old oil drained', 'New filter fitted']);
    }
  });

  it('only accepts findings once the inspection has started', async () => {
    const s = await arrived(false);
    expect((await s.mechanic.api.put(`/mechanic/jobs/${s.id}/inspection`, { summary: 'Early' }).expect(409)).body.code).toBe('INSPECTION_NOT_ALLOWED_NOW');
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/inspection/start`).expect(200);
    await s.mechanic.api.put(`/mechanic/jobs/${s.id}/inspection`, { summary: 'x'.repeat(1001) }).expect(400);
    await s.mechanic.api.put(`/mechanic/jobs/${s.id}/inspection`, { faultyComponents: [{ component: 'a' }] }).expect(400);
    await s.mechanic.api.put(`/mechanic/jobs/${s.id}/inspection`, { summary: 'Fine' }).expect(200);
  });
});

describe('cancelling and the tracker', () => {
  it('lets the customer cancel while the mechanic is inspecting, and the tracker says so', async () => {
    const s = await arrived(false);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/inspection/start`).expect(200);
    const cancelled = (await s.customer.api.post(`/bookings/${s.id}/cancel`, { reason: 'Sold the tractor' }).expect(200)).body;
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.tracker).toMatchObject({ cancelled: true, currentKey: null });
    expect(stateOf(cancelled, 'inspection')).toBe('done');
  });

  it('marks the optional "mechanic confirmed" step done when the mechanic confirms the visit with the customer', async () => {
    const world = await createWorld(prisma);
    const customer = await createCustomer(app, prisma, world);
    const site = randomPoint();
    const mechanic = await createMechanic(app, prisma, world, { at: northBy(site, 2) });
    const id = (await customer.api.post('/bookings', bookingBody(world, customer, { at: site })).expect(201)).body.id as string;
    const waiting = (await customer.api.get(`/bookings/${id}`).expect(200)).body;
    expect(waiting.tracker.currentKey).toBe('review');
    expect(stateOf(waiting, 'assigned')).toBe('upcoming');

    await admin.post(`/admin/bookings/${id}/assign`, { mechanicId: mechanic.mechanicId }).expect(200);
    await mechanic.api.post(`/mechanic/jobs/${id}/confirm`, {}).expect(200);
    const confirmed = (await customer.api.get(`/bookings/${id}`).expect(200)).body;
    expect(stateOf(confirmed, 'assigned')).toBe('done');
    expect(stateOf(confirmed, 'confirmed')).toBe('done');
    expect(confirmed.tracker.currentKey).toBe('on_the_way');
  });

  it('lets the customer cancel while their first estimate is still unanswered, and retires that estimate', async () => {
    const s = await arrived(false);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/inspection/start`).expect(200);
    await sendEstimate(s).expect(200);

    const cancelled = (await s.customer.api.post(`/bookings/${s.id}/cancel`, { reason: 'Found another mechanic' }).expect(200)).body;
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.estimates[0]).toMatchObject({ status: 'EXPIRED', decisionNote: 'The booking was cancelled' });
    expect(cancelled.tracker.cancelled).toBe(true);
    // The mechanic is free again and the customer can no longer answer a dead estimate.
    expect((await s.customer.api.post(`/bookings/${s.id}/estimates/${cancelled.estimates[0].id}/approve`, {}).expect(409)).body.code).toBe('ESTIMATE_ALREADY_DECIDED');
    expect((await s.mechanic.api.get('/mechanic/jobs?scope=active').expect(200)).body.items.map((j: Body) => j.id)).not.toContain(s.id);
  });

  it('lets an admin cancel a booking stuck waiting for an unresponsive customer', async () => {
    const s = await arrived(false);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/inspection/start`).expect(200);
    await sendEstimate(s).expect(200);
    expect((await admin.post(`/admin/bookings/${s.id}/cancel`, { reason: 'Customer unreachable' }).expect(200)).body.status).toBe('CANCELLED');
  });

  it('does NOT let a pending extra-work estimate be used to cancel a job that is already under way', async () => {
    const s = await arrived(true);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/start`).expect(200);
    await sendEstimate(s, [{ type: 'LABOUR', description: 'Extra cleaning', quantity: 1, unitPrice: '100.00' }]).expect(200);
    expect((await s.customer.api.post(`/bookings/${s.id}/cancel`, { reason: 'Changed my mind' }).expect(409)).body.code).toBe('BOOKING_NOT_CANCELLABLE');
    expect((await admin.post(`/admin/bookings/${s.id}/cancel`, { reason: 'Trying to cancel' }).expect(409)).body.code).toBe('BOOKING_NOT_CANCELLABLE');
    expect((await admin.get(`/admin/bookings/${s.id}`).expect(200)).body.status).toBe('AWAITING_APPROVAL'); // untouched
  });

  it('shows the whole journey of a priced job to all three roles identically, down to payment', async () => {
    const s = await arrived(true);
    await s.mechanic.api.post(`/mechanic/jobs/${s.id}/start`).expect(200);
    const done = (await finish(s)).body;
    expect(done.tracker.currentKey).toBe('payment_pending');

    await s.customer.api.post(`/bookings/${s.id}/pay/simulate`).expect(200);
    const asCustomer = (await s.customer.api.get(`/bookings/${s.id}`).expect(200)).body;
    const asMechanic = (await s.mechanic.api.get(`/mechanic/jobs/${s.id}`).expect(200)).body;
    const asAdmin = (await admin.get(`/admin/bookings/${s.id}`).expect(200)).body;
    expect(asMechanic.tracker).toEqual(asCustomer.tracker);
    expect(asAdmin.tracker).toEqual(asCustomer.tracker);
    expect(asCustomer.tracker.currentKey).toBeNull();
    expect((asCustomer.tracker.stages as Body[]).map((x) => `${x.key}:${x.state}`)).toEqual([
      'submitted:done', 'review:done', 'assigned:done', 'confirmed:skipped', 'on_the_way:done', 'reached:done', 'inspection:skipped',
      'estimate:skipped', 'approval:skipped', 'in_progress:done', 'completed:done', 'payment_pending:done', 'paid:done', 'closed:done',
    ]);
    expect(stage(asCustomer, 'paid').at).toEqual(expect.any(String));
  });
});
