import { Logger } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { HealthController } from './health.controller.js';
import { PrismaHealthIndicator } from './prisma.health-indicator.js';

function indicatorWith(queryRaw: () => Promise<unknown>) {
  const prisma = { $queryRaw: vi.fn(queryRaw) } as unknown as PrismaService;
  return new PrismaHealthIndicator(new HealthIndicatorService(), prisma);
}

describe('HealthController.live', () => {
  it('reports ok without touching any dependency', () => {
    const controller = new HealthController(undefined as never, undefined as never);
    const body = controller.live();
    expect(body.status).toBe('ok');
    expect(body.service).toBe('tractor-platform-backend');
    expect(Number.isInteger(body.uptimeSeconds)).toBe(true);
    expect(new Date(body.timestamp).toISOString()).toBe(body.timestamp);
  });
});

describe('PrismaHealthIndicator', () => {
  let logged: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('is up when the database answers', async () => {
    expect(await indicatorWith(async () => [{ '?column?': 1 }]).isHealthy()).toEqual({ database: { status: 'up' } });
  });

  it('is down, with a generic message, when the query fails; the real cause is only logged', async () => {
    const cause = 'connect ECONNREFUSED 127.0.0.1:5433 (postgresql://tractor_app:s3cret@127.0.0.1:5433/x)';
    const result = await indicatorWith(() => Promise.reject(new Error(cause))).isHealthy();

    expect(result).toEqual({ database: { status: 'down', message: 'database unreachable' } });
    expect(JSON.stringify(result)).not.toContain('s3cret');
    // The log keeps the useful cause for the operator, with the password masked.
    const line = String(logged.mock.calls[0]?.[0]);
    expect(line).toContain('ECONNREFUSED');
    expect(line).not.toContain('s3cret');
  });

  it('is down when the database does not answer within the timeout (does not hang the probe)', async () => {
    const never = () => new Promise<never>(() => undefined);
    const started = Date.now();
    const result = await indicatorWith(never).isHealthy('database', 30);

    expect(result.database.status).toBe('down');
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
