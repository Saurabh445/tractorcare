import { randomBytes, randomInt } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { localDate } from '../../src/common/business-time.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { registerPerson, uniqueName } from './auth-helpers.js';

/**
 * Helpers for the booking / dispatch / money suites. The test database is shared and nothing in it can be deleted
 * (append-only triggers), so every test builds its own world: its own catalogue, people and, crucially, its own
 * patch of map. Mechanics from other tests (or earlier runs) are far away and never receive these offers.
 */

export interface Point {
  lat: number;
  lng: number;
}

/** A random point, far from where any other test works with overwhelming probability. */
export function randomPoint(): Point {
  return { lat: randomInt(-6000, 6000) / 100, lng: randomInt(-17000, 17000) / 100 };
}

/** Moves a point roughly `km` kilometres north (1 degree of latitude is ~111.2 km). */
export const northBy = (p: Point, km: number): Point => ({ lat: p.lat + km / 111.2, lng: p.lng });

/** The business-local date `days` from now, as YYYY-MM-DD (the business zone in tests is UTC+05:30). */
export const dayFromNow = (days: number): string => localDate(new Date(Date.now() + days * 86_400_000), 330);

export interface World {
  categoryId: string;
  brandId: string;
  modelId: string;
  taxRateId: string;
  /** 1000 base + 200 labour, taxed at 18%. */
  serviceTaxedId: string;
  /** 500 base, no labour, no tax. */
  servicePlainId: string;
  /** A service with no price anywhere. */
  serviceUnpricedId: string;
  slotId: string;
  slotLabel: string;
}

const HP = 45;

export async function createWorld(prisma: PrismaService): Promise<World> {
  const tag = randomBytes(4).toString('hex');
  const category = await prisma.serviceCategory.create({ data: { name: `E2E category ${tag}` } });
  const brand = await prisma.tractorBrand.create({ data: { name: `E2E brand ${tag}` } });
  const model = await prisma.tractorModel.create({ data: { brandId: brand.id, name: `E2E model ${tag}`, horsepower: HP } });
  const tax = await prisma.taxRate.create({ data: { code: `T${tag}`, name: 'E2E 18%', rate: '18' } });
  const mk = (name: string, taxRateId?: string) => prisma.service.create({ data: { categoryId: category.id, name: `${name} ${tag}`, taxRateId, estimatedDurationMin: 60 } });
  const taxed = await mk('Taxed service', tax.id);
  const plain = await mk('Plain service');
  const unpriced = await mk('Unpriced service');
  const from = new Date(Date.now() - 86_400_000);
  await prisma.servicePricing.createMany({
    data: [
      { serviceId: taxed.id, basePrice: '1000', labourCharge: '200', validFrom: from },
      { serviceId: plain.id, basePrice: '500', labourCharge: '0', validFrom: from },
    ],
  });
  const slot = await prisma.timeSlot.create({
    data: { label: `E2E slot ${tag}`, startTime: new Date('1970-01-01T09:00:00Z'), endTime: new Date('1970-01-01T12:00:00Z') },
  });
  return {
    categoryId: category.id,
    brandId: brand.id,
    modelId: model.id,
    taxRateId: tax.id,
    serviceTaxedId: taxed.id,
    servicePlainId: plain.id,
    serviceUnpricedId: unpriced.id,
    slotId: slot.id,
    slotLabel: slot.label,
  };
}

/** Authenticated HTTP calls under /api/v1. */
export function as(app: INestApplication, token: string) {
  const http = () => request(app.getHttpServer());
  const auth = (r: request.Test) => r.set('Authorization', `Bearer ${token}`);
  const url = (path: string) => `/api/v1${path}`;
  return {
    get: (path: string) => auth(http().get(url(path))),
    post: (path: string, body: object = {}) => auth(http().post(url(path))).send(body),
    patch: (path: string, body: object = {}) => auth(http().patch(url(path))).send(body),
    put: (path: string, body: object = {}) => auth(http().put(url(path))).send(body),
    delete: (path: string) => auth(http().delete(url(path))),
  };
}
export type Api = ReturnType<typeof as>;

export interface TestMechanic {
  api: Api;
  token: string;
  userId: string;
  mechanicId: string;
  phone: string;
  name: string;
}

export interface MechanicOptions {
  at: Point;
  radiusKm?: number;
  /** Default: approved, on duty, skilled in the world's category, with a 10% commission rule. */
  approved?: boolean;
  available?: boolean;
  skilled?: boolean;
  commissionPercent?: string;
}

/**
 * Signs a mechanic up through the real OTP flow and then prepares the profile directly in the database
 * (approval is exercised through the admin API in its own test).
 */
export async function createMechanic(app: INestApplication, prisma: PrismaService, world: World, options: MechanicOptions): Promise<TestMechanic> {
  const name = uniqueName('Mechanic');
  const person = await registerPerson(app, 'mechanic', undefined, name);
  const mechanic = await prisma.mechanic.findUniqueOrThrow({ where: { userId: person.userId } });
  const approved = options.approved ?? true;
  await prisma.mechanic.update({
    where: { id: mechanic.id },
    data: { approvalStatus: approved ? 'APPROVED' : 'PENDING', isAvailable: approved && (options.available ?? true) },
  });
  await prisma.mechanicServiceArea.create({
    data: { mechanicId: mechanic.id, label: 'E2E area', centerLat: options.at.lat, centerLng: options.at.lng, radiusKm: options.radiusKm ?? 25 },
  });
  if (options.skilled ?? true) {
    await prisma.mechanicSkill.create({ data: { mechanicId: mechanic.id, serviceCategoryId: world.categoryId } });
  }
  await prisma.commissionRule.create({
    data: { scope: 'MECHANIC', mechanicId: mechanic.id, percent: options.commissionPercent ?? '10', appliesTo: 'LABOUR_AND_SERVICE', effectiveFrom: new Date(Date.now() - 86_400_000) },
  });
  return { api: as(app, person.tokens.accessToken), token: person.tokens.accessToken, userId: person.userId, mechanicId: mechanic.id, phone: person.phone, name };
}

export interface TestCustomer {
  api: Api;
  token: string;
  userId: string;
  customerId: string;
  phone: string;
  name: string;
  tractorId: string;
}

export async function createCustomer(app: INestApplication, prisma: PrismaService, world: World): Promise<TestCustomer> {
  const name = uniqueName('Customer');
  const person = await registerPerson(app, 'customer', undefined, name);
  const api = as(app, person.tokens.accessToken);
  const customer = await prisma.customer.findUniqueOrThrow({ where: { userId: person.userId } });
  const tractor = await api
    .post('/customer/tractors', { tractorModelId: world.modelId, registrationNumber: `E2E${randomBytes(4).toString('hex')}`.toUpperCase(), manufacturingYear: 2019 })
    .expect(201);
  return { api, token: person.tokens.accessToken, userId: person.userId, customerId: customer.id, phone: person.phone, name, tractorId: tractor.body.id as string };
}

export interface BookingInput {
  tractorId?: string;
  serviceIds?: string[];
  date?: string;
  at: Point;
}

export const bookingBody = (world: World, customer: TestCustomer, input: BookingInput) => ({
  tractorId: input.tractorId ?? customer.tractorId,
  serviceIds: input.serviceIds ?? [world.serviceTaxedId],
  date: input.date ?? dayFromNow(2),
  timeSlotId: world.slotId,
  serviceAddress: 'E2E farm road, near the water tank',
  serviceLat: input.at.lat,
  serviceLng: input.at.lng,
});
