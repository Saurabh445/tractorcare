import type { INestApplication } from '@nestjs/common';
import { createAdminAndLogin, DEV_CODE, installSettings } from './support/auth-helpers.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { as, bookingBody, createCustomer, createMechanic, createWorld, dayFromNow, northBy, randomPoint, type Api, type TestCustomer, type TestMechanic, type World } from './support/domain-helpers.js';
import { createTestApp } from './support/test-app.js';

/**
 * The whole product in one story, through the real HTTP API and the real database:
 * a customer books, mechanics are offered the job, one accepts, the work is done with an extra part the customer
 * approves, the customer's code completes the job, an invoice is issued, it is paid, and the platform settles up.
 */
describe('booking journey: online (simulated) payment', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let restoreSettings: () => Promise<void>;
  let world: World;
  let admin: Api;
  let customer: TestCustomer;
  let winner: TestMechanic;
  let loser: TestMechanic;
  const site = randomPoint();
  let bookingId: string;
  let offerOfWinner: string;
  let offerOfLoser: string;
  let partId: string;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    restoreSettings = await installSettings(prisma, { dispatchMode: 'automatic' });
    world = await createWorld(prisma);
    admin = as(app, (await createAdminAndLogin(app, { role: 'SUPER_ADMIN' })).tokens.accessToken);
    customer = await createCustomer(app, prisma, world);
    winner = await createMechanic(app, prisma, world, { at: northBy(site, 5) });
    loser = await createMechanic(app, prisma, world, { at: northBy(site, 8) });
  });
  afterAll(async () => {
    await restoreSettings();
    await app.close();
  });

  it('shows the customer the price for THEIR tractor, and nothing for a service that has no price', async () => {
    const res = await customer.api.get(`/catalogue/services?tractorId=${customer.tractorId}`).expect(200);
    const taxed = (res.body as { id: string; price: Record<string, string> | null }[]).find((s) => s.id === world.serviceTaxedId);
    expect(taxed?.price).toEqual({ basePrice: '1000.00', labourCharge: '200.00', taxRatePercent: '18', total: '1416.00' });
    const unpriced = (res.body as { id: string; price: unknown }[]).find((s) => s.id === world.serviceUnpricedId);
    expect(unpriced?.price).toBeNull();
  });

  it('refuses to book a service that has no price, and a slot that has already passed', async () => {
    const noPrice = await customer.api.post('/bookings', bookingBody(world, customer, { at: site, serviceIds: [world.serviceUnpricedId] })).expect(422);
    expect(noPrice.body.code).toBe('NO_PRICE_FOR_SERVICE');
    const past = await customer.api.post('/bookings', bookingBody(world, customer, { at: site, date: '2020-01-01' })).expect(422);
    expect(past.body.code).toBe('SLOT_IN_PAST');
  });

  it('books two services: the price is pinned in an approved quotation, and the job goes out to nearby mechanics', async () => {
    const res = await customer.api.post('/bookings', bookingBody(world, customer, { at: site, serviceIds: [world.serviceTaxedId, world.servicePlainId] })).expect(201);
    bookingId = res.body.id as string;
    expect(res.body.bookingNo).toMatch(/^BK-\d{4}-\d{6}$/);
    expect(res.body.status).toBe('SEARCHING');
    expect(res.body.quote).toMatchObject({ status: 'APPROVED', subtotal: '1700.00', taxTotal: '216.00', grandTotal: '1916.00' });
    expect(res.body.quote.lines.map((l: { description: string }) => l.description)).toEqual([
      expect.stringContaining('Taxed service'),
      expect.stringContaining('Taxed service'),
      expect.stringContaining('Plain service'),
    ]);
    expect(res.body.mechanic).toBeNull();
    expect(res.body.completionCode).toBeUndefined();

    // Changing the catalogue price afterwards does not touch this booking.
    await prisma.servicePricing.updateMany({ where: { serviceId: world.serviceTaxedId }, data: { basePrice: '9999' } });
    const again = await customer.api.get(`/bookings/${bookingId}`).expect(200);
    expect(again.body.quote.grandTotal).toBe('1916.00');
    await prisma.servicePricing.updateMany({ where: { serviceId: world.serviceTaxedId }, data: { basePrice: '1000' } });
  });

  it('refuses a second live booking for the same tractor and slot', async () => {
    const dup = await customer.api.post('/bookings', bookingBody(world, customer, { at: site, serviceIds: [world.servicePlainId] })).expect(409);
    expect(dup.body.code).toBe('DUPLICATE_BOOKING');
  });

  it('offers the job to both mechanics in range, nearest first in the data, and to nobody else', async () => {
    const wInbox = await winner.api.get('/mechanic/offers').expect(200);
    const lInbox = await loser.api.get('/mechanic/offers').expect(200);
    expect(wInbox.body).toHaveLength(1);
    expect(lInbox.body).toHaveLength(1);
    offerOfWinner = wInbox.body[0].id as string;
    offerOfLoser = lInbox.body[0].id as string;
    expect(wInbox.body[0]).toMatchObject({ bookingId, serviceAddress: expect.stringContaining('farm road'), jobValue: '1916.00', slotLabel: world.slotLabel });
    expect(wInbox.body[0].distanceKm).toBeCloseTo(5, 0);
    expect(wInbox.body[0]).not.toHaveProperty('customerName');
  });

  it('does not tell a mechanic who the customer is until the job is theirs', async () => {
    const res = await loser.api.get(`/mechanic/jobs/${bookingId}`).expect(200);
    expect(res.body.customer).toBeNull();
  });

  it('gives the job to the first mechanic to accept, and tells the second it is gone', async () => {
    const [a, b] = await Promise.all([winner.api.post(`/mechanic/offers/${offerOfWinner}/accept`), loser.api.post(`/mechanic/offers/${offerOfLoser}/accept`)]);
    const statuses = [a.status, b.status].sort((x, y) => x - y);
    expect(statuses).toEqual([200, 409]);
    const accepted = a.status === 200 ? winner : loser;
    const refused = a.status === 200 ? b : a;
    expect(refused.body.code).toBe('OFFER_NO_LONGER_AVAILABLE');

    // Whoever won, make that mechanic the one the rest of the story follows.
    if (accepted !== winner) {
      const swap = winner;
      winner = loser;
      loser = swap;
    }
    const open = await loser.api.get('/mechanic/offers').expect(200);
    expect(open.body).toEqual([]);
    const rows = await prisma.bookingAssignment.findMany({ where: { bookingId } });
    expect(rows.filter((r) => r.status === 'ACCEPTED')).toHaveLength(1);
  });

  it('lets the customer see who is coming, and the mechanic see the customer', async () => {
    const mine = await customer.api.get(`/bookings/${bookingId}`).expect(200);
    expect(mine.body.status).toBe('ASSIGNED');
    expect(mine.body.mechanic).toMatchObject({ fullName: winner.name, phone: winner.phone });
    const theirs = await winner.api.get(`/mechanic/jobs/${bookingId}`).expect(200);
    expect(theirs.body.customer).toMatchObject({ fullName: customer.name, phone: customer.phone });
  });

  it('refuses steps out of order', async () => {
    const early = await winner.api.post(`/mechanic/jobs/${bookingId}/start`).expect(409);
    expect(early.body.code).toBe('ILLEGAL_TRANSITION');
    const noCode = await winner.api.post(`/mechanic/jobs/${bookingId}/complete`, { code: DEV_CODE }).expect(409);
    expect(noCode.body.code).toBe('NOT_AWAITING_CODE');
  });

  it('follows the job on site: on the way, arrived, started', async () => {
    await winner.api.post(`/mechanic/jobs/${bookingId}/en-route`).expect(200);
    await winner.api.post(`/mechanic/jobs/${bookingId}/arrived`, northBy(site, 0)).expect(200);
    const res = await winner.api.post(`/mechanic/jobs/${bookingId}/start`).expect(200);
    expect(res.body.status).toBe('IN_PROGRESS');
  });

  it('pauses for approval when an extra part is proposed, and cannot finish until the customer answers', async () => {
    const res = await winner.api.post(`/mechanic/jobs/${bookingId}/parts`, { name: 'Oil filter', quantity: 2, unitPrice: '150' }).expect(200);
    expect(res.body.status).toBe('AWAITING_APPROVAL');
    partId = res.body.parts[0].id as string;
    expect(res.body.parts[0]).toMatchObject({ status: 'PROPOSED', lineTotal: '300.00' });

    const blocked = await winner.api.post(`/mechanic/jobs/${bookingId}/work-done`, { workSummary: 'Changed the oil and filters' }).expect(409);
    expect(blocked.body.code).toBe('ILLEGAL_TRANSITION');

    const approved = await customer.api.post(`/bookings/${bookingId}/parts/${partId}/approve`).expect(200);
    expect(approved.body.status).toBe('IN_PROGRESS');
    expect(approved.body.parts[0].status).toBe('APPROVED');
    await customer.api.post(`/bookings/${bookingId}/parts/${partId}/approve`).expect(409);
  });

  it('issues the customer a completion code when the work is done, and shows it only to the customer', async () => {
    const done = await winner.api.post(`/mechanic/jobs/${bookingId}/work-done`, { workSummary: 'Changed the oil and filters', engineHours: 1250.5 }).expect(200);
    expect(done.body.status).toBe('COMPLETION_PENDING');
    expect(done.body.completionCode).toBeUndefined();
    const mine = await customer.api.get(`/bookings/${bookingId}`).expect(200);
    expect(mine.body.completionCode).toBe(DEV_CODE);
  });

  it('counts wrong codes, and completes with the right one', async () => {
    const wrong = await winner.api.post(`/mechanic/jobs/${bookingId}/complete`, { code: '000000' }).expect(422);
    expect(wrong.body).toMatchObject({ code: 'INVALID_COMPLETION_CODE', context: { attemptsLeft: 4 } });
    const res = await winner.api.post(`/mechanic/jobs/${bookingId}/complete`, { code: DEV_CODE }).expect(200);
    expect(res.body.status).toBe('COMPLETED');
    expect(res.body.job.customerAckMethod).toBe('COMPLETION_CODE');
  });

  it('issues an invoice built only from the approved quote and approved parts, with tax and totals that add up', async () => {
    const res = await customer.api.get(`/bookings/${bookingId}`).expect(200);
    const invoice = res.body.invoice;
    expect(invoice.invoiceNo).toMatch(/^INV\/\d{4}-\d{2}\/\d{6}$/);
    expect(invoice).toMatchObject({ subtotal: '2000.00', discountTotal: '0.00', taxTotal: '216.00', grandTotal: '2216.00' });
    expect(invoice.lines.map((l: { itemType: string; lineTotal: string }) => [l.itemType, l.lineTotal])).toEqual([
      ['SERVICE', '1180.00'],
      ['LABOUR', '236.00'],
      ['SERVICE', '500.00'],
      ['PART', '300.00'],
    ]);
    const sum = invoice.lines.reduce((a: number, l: { lineTotal: string }) => a + Number(l.lineTotal), 0);
    expect(sum).toBeCloseTo(Number(invoice.grandTotal), 2);
  });

  it('fixes the commission at completion: 10% of the service and labour, not of the parts or tax', async () => {
    const commission = await prisma.commission.findUniqueOrThrow({ where: { bookingId } });
    expect(commission.baseAmount.toFixed(2)).toBe('1700.00');
    expect(commission.commissionAmount.toFixed(2)).toBe('170.00');
    expect(commission.mechanicPayable.toFixed(2)).toBe('2046.00');
  });

  it('records the mechanic and tractor effects of completing', async () => {
    const mechanic = await prisma.mechanic.findUniqueOrThrow({ where: { id: winner.mechanicId } });
    expect(mechanic.jobsCompleted).toBe(1);
    const tractor = await prisma.tractor.findUniqueOrThrow({ where: { id: customer.tractorId } });
    expect(tractor.engineHours.toString()).toBe('1250.5');
  });

  it('keeps a complete, ordered history of the booking', async () => {
    const res = await customer.api.get(`/bookings/${bookingId}`).expect(200);
    expect(res.body.timeline.map((t: { status: string }) => t.status)).toEqual([
      'REQUESTED', 'SEARCHING', 'ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS', 'AWAITING_APPROVAL', 'IN_PROGRESS', 'COMPLETION_PENDING', 'COMPLETED',
    ]);
  });

  it('lets the customer pay with the simulated online payment exactly once, flagged as simulated', async () => {
    const paid = await customer.api.post(`/bookings/${bookingId}/pay/simulate`).expect(200);
    expect(paid.body.payment).toMatchObject({ method: 'ONLINE', status: 'SUCCEEDED', amount: '2216.00', isSimulated: true });
    const twice = await customer.api.post(`/bookings/${bookingId}/pay/simulate`).expect(409);
    expect(twice.body.code).toBe('ALREADY_PAID');
    const cash = await winner.api.post(`/mechanic/jobs/${bookingId}/cash-payment`).expect(409);
    expect(cash.body.code).toBe('ALREADY_PAID');
  });

  it('credits the mechanic the platform owes them in the ledger', async () => {
    const earnings = await winner.api.get('/mechanic/earnings').expect(200);
    expect(earnings.body).toMatchObject({ balance: '2046.00', unsettledBalance: '2046.00', jobsCompleted: 1 });
    expect(earnings.body.entries[0]).toMatchObject({ entryType: 'ONLINE_PAYABLE', amount: '2046.00' });
  });

  it('shows the admin the booking, invoice, payment and ledger, with simulated money labelled', async () => {
    const booking = await admin.get(`/admin/bookings/${bookingId}`).expect(200);
    expect(booking.body.assignments.map((a: { status: string }) => a.status).sort()).toEqual(['ACCEPTED', 'CANCELLED']);
    const payments = await admin.get('/admin/payments').expect(200);
    expect(payments.body.items.find((p: { bookingId: string }) => p.bookingId === bookingId)).toMatchObject({ isSimulated: true, status: 'SUCCEEDED' });
    const invoices = await admin.get(`/admin/invoices?search=${booking.body.invoice.invoiceNo}`).expect(200);
    expect(invoices.body.items[0]).toMatchObject({ paymentStatus: 'SUCCEEDED', paymentSimulated: true });
    const overview = await admin.get('/admin/overview').expect(200);
    expect(overview.body.bookings.byStatus.COMPLETED).toBeGreaterThanOrEqual(1);
    expect(overview.body.paymentsMode).toBe('simulated');
    expect(overview.body.money.onlineIsSimulated).toBe(true);
  });

  it('settles up: draft, approve (locks the ledger entries), pay (zeroes the balance)', async () => {
    const draft = await admin.post('/admin/settlements', { mechanicId: winner.mechanicId }).expect(201);
    expect(draft.body).toMatchObject({ status: 'DRAFT', payableTotal: '2046.00', receivableTotal: '0.00', netAmount: '2046.00', direction: 'PAY_MECHANIC' });

    await admin.post(`/admin/settlements/${draft.body.id}/pay`, { payoutReference: 'UTR-TEST-1' }).expect(409);
    const approved = await admin.post(`/admin/settlements/${draft.body.id}/approve`).expect(200);
    expect(approved.body.status).toBe('APPROVED');
    expect(approved.body.entries).toHaveLength(1);

    const paid = await admin.post(`/admin/settlements/${draft.body.id}/pay`, { payoutReference: 'UTR-TEST-1' }).expect(200);
    expect(paid.body).toMatchObject({ status: 'PAID', payoutReference: 'UTR-TEST-1' });

    const earnings = await winner.api.get('/mechanic/earnings').expect(200);
    expect(earnings.body.balance).toBe('0.00');
    expect(earnings.body.unsettledBalance).toBe('0.00');
    const again = await admin.post('/admin/settlements', { mechanicId: winner.mechanicId }).expect(422);
    expect(again.body.code).toBe('NOTHING_TO_SETTLE');
  });

  it('refuses a settlement approval when the ledger moved after the draft', async () => {
    // A second paid job for the same mechanic, then a draft, then more ledger activity before approval.
    const second = await customer.api.post('/bookings', bookingBody(world, customer, { at: site, serviceIds: [world.servicePlainId], date: dayFromNow(5) })).expect(201);
    const offers = await winner.api.get('/mechanic/offers').expect(200);
    const offer = offers.body.find((o: { bookingId: string }) => o.bookingId === second.body.id) as { id: string };
    await winner.api.post(`/mechanic/offers/${offer.id}/accept`).expect(200);
    for (const step of ['en-route', 'arrived', 'start']) await winner.api.post(`/mechanic/jobs/${second.body.id}/${step}`).expect(200);
    await winner.api.post(`/mechanic/jobs/${second.body.id}/work-done`, { workSummary: 'Routine service' }).expect(200);
    await winner.api.post(`/mechanic/jobs/${second.body.id}/complete`, { code: DEV_CODE }).expect(200);
    await customer.api.post(`/bookings/${second.body.id}/pay/simulate`).expect(200);

    const draft = await admin.post('/admin/settlements', { mechanicId: winner.mechanicId }).expect(201);
    expect(draft.body.netAmount).toBe('450.00'); // 500 - 10% commission
    // New ledger activity lands in the draft's period before it is approved.
    await prisma.ledgerEntry.create({ data: { mechanicId: winner.mechanicId, entryType: 'ADJUSTMENT', amount: '10', memo: 'e2e late entry', occurredAt: new Date(Date.parse(draft.body.periodEnd) - 1000) } });
    const stale = await admin.post(`/admin/settlements/${draft.body.id}/approve`).expect(409);
    expect(stale.body.code).toBe('SETTLEMENT_STALE');
  });
});


describe('booking journey: cash payment', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let restoreSettings: () => Promise<void>;
  let world: World;
  let admin: Api;
  let customer: TestCustomer;
  let mechanic: TestMechanic;
  const site = randomPoint();

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    restoreSettings = await installSettings(prisma, { dispatchMode: 'automatic' });
    world = await createWorld(prisma);
    admin = as(app, (await createAdminAndLogin(app, { role: 'SUPER_ADMIN' })).tokens.accessToken);
    customer = await createCustomer(app, prisma, world);
    mechanic = await createMechanic(app, prisma, world, { at: northBy(site, 3), commissionPercent: '10' });
  });
  afterAll(async () => {
    await restoreSettings();
    await app.close();
  });

  it('turns cash collected by the mechanic into a commission the mechanic owes the platform, once an admin confirms', async () => {
    const booking = await customer.api.post('/bookings', bookingBody(world, customer, { at: site, serviceIds: [world.servicePlainId] })).expect(201);
    const id = booking.body.id as string;
    const offers = await mechanic.api.get('/mechanic/offers').expect(200);
    await mechanic.api.post(`/mechanic/offers/${offers.body[0].id}/accept`).expect(200);
    for (const step of ['en-route', 'arrived', 'start']) await mechanic.api.post(`/mechanic/jobs/${id}/${step}`).expect(200);
    await mechanic.api.post(`/mechanic/jobs/${id}/work-done`, { workSummary: 'Routine service' }).expect(200);
    await mechanic.api.post(`/mechanic/jobs/${id}/complete`, { code: DEV_CODE }).expect(200);

    // Cash cannot be recorded before the job is complete, and only by the mechanic who did it.
    const stranger = await createMechanic(app, prisma, world, { at: northBy(site, 1) });
    await stranger.api.post(`/mechanic/jobs/${id}/cash-payment`).expect(404);

    const recorded = await mechanic.api.post(`/mechanic/jobs/${id}/cash-payment`).expect(200);
    expect(recorded.body.payment).toMatchObject({ method: 'CASH', status: 'RECORDED', amount: '500.00', isSimulated: false });
    // Not counted yet: nothing in the ledger until an admin confirms.
    expect((await mechanic.api.get('/mechanic/earnings').expect(200)).body.balance).toBe('0.00');
    await mechanic.api.post(`/mechanic/jobs/${id}/cash-payment`).expect(409);
    // A customer cannot "simulate" over a recorded cash payment either.
    await customer.api.post(`/bookings/${id}/pay/simulate`).expect(409);

    const payments = await admin.get('/admin/payments?status=RECORDED').expect(200);
    const mine = payments.body.items.find((p: { bookingId: string }) => p.bookingId === id) as { id: string };
    const confirmed = await admin.post(`/admin/payments/${mine.id}/confirm`).expect(200);
    expect(confirmed.body.status).toBe('SUCCEEDED');
    await admin.post(`/admin/payments/${mine.id}/confirm`).expect(409);

    const earnings = await mechanic.api.get('/mechanic/earnings').expect(200);
    expect(earnings.body.balance).toBe('-50.00'); // 10% of 500 owed to the platform
    expect(earnings.body.entries[0]).toMatchObject({ entryType: 'CASH_RECEIVABLE', amount: '-50.00' });

    const draft = await admin.post('/admin/settlements', { mechanicId: mechanic.mechanicId }).expect(201);
    expect(draft.body).toMatchObject({ payableTotal: '0.00', receivableTotal: '50.00', netAmount: '-50.00', direction: 'MECHANIC_PAYS_PLATFORM' });
    await admin.post(`/admin/settlements/${draft.body.id}/approve`).expect(200);
    await admin.post(`/admin/settlements/${draft.body.id}/pay`, { payoutReference: 'MECH-REMIT-1' }).expect(200);
    expect((await mechanic.api.get('/mechanic/earnings').expect(200)).body.balance).toBe('0.00');
  });

  it('lets an admin reject a cash payment that did not happen, so it can be recorded again', async () => {
    const booking = await customer.api.post('/bookings', bookingBody(world, customer, { at: site, serviceIds: [world.servicePlainId], date: dayFromNow(9) })).expect(201);
    const id = booking.body.id as string;
    const offers = await mechanic.api.get('/mechanic/offers').expect(200);
    await mechanic.api.post(`/mechanic/offers/${offers.body[0].id}/accept`).expect(200);
    for (const step of ['en-route', 'arrived', 'start']) await mechanic.api.post(`/mechanic/jobs/${id}/${step}`).expect(200);
    await mechanic.api.post(`/mechanic/jobs/${id}/work-done`, { workSummary: 'Routine service' }).expect(200);
    await mechanic.api.post(`/mechanic/jobs/${id}/complete`, { code: DEV_CODE }).expect(200);
    await mechanic.api.post(`/mechanic/jobs/${id}/cash-payment`).expect(200);

    const payment = await prisma.payment.findFirstOrThrow({ where: { bookingId: id } });
    await admin.post(`/admin/payments/${payment.id}/reject`, { reason: 'Customer says no cash was handed over' }).expect(200);
    expect(await prisma.ledgerEntry.count({ where: { paymentId: payment.id } })).toBe(0);
    const again = await mechanic.api.post(`/mechanic/jobs/${id}/cash-payment`).expect(200);
    expect(again.body.payment.status).toBe('RECORDED');
  });
});
