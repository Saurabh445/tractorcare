import type { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module.js';
import { configureApp, initializeApp } from '../../src/app.setup.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { assertTestDatabase } from './test-database.js';

export interface TestAppOptions {
  /** Serve the API explorer (as in development). */
  swaggerUi?: boolean;
  /** Replace the database client, e.g. with one that always fails, to test degraded behaviour. */
  prisma?: Partial<Record<keyof PrismaService, unknown>>;
  /** Extra controllers mounted next to the real ones (used to prove the access guard fails closed). */
  controllers?: Type<unknown>[];
}

/** Boots the real AppModule with the real production setup (helmet, CORS, prefix, filters), in memory. */
export async function createTestApp(options: TestAppOptions = {}): Promise<INestApplication> {
  assertTestDatabase();
  const builder = Test.createTestingModule({ imports: [AppModule], controllers: options.controllers ?? [] });
  if (options.prisma) builder.overrideProvider(PrismaService).useValue(options.prisma);

  const app = (await builder.compile()).createNestApplication();
  configureApp(app, { swaggerUi: options.swaggerUi });
  await initializeApp(app);
  return app;
}
