import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './support/test-app.js';

describe('health endpoints and HTTP wiring (real app, test database)', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  describe('GET /health (liveness)', () => {
    it('answers 200 with service info and a request id', async () => {
      const res = await request(app.getHttpServer()).get('/health').expect(200);
      expect(res.body).toMatchObject({ status: 'ok', service: 'tractor-platform-backend' });
      expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('is not served under the versioned prefix', async () => {
      const res = await request(app.getHttpServer()).get('/api/v1/health').expect(404);
      expect(res.headers['content-type']).toContain('application/problem+json');
    });
  });

  describe('GET /health/ready (readiness)', () => {
    it('reports the database as up when it is reachable', async () => {
      const res = await request(app.getHttpServer()).get('/health/ready').expect(200);
      expect(res.body).toMatchObject({ status: 'ok', details: { database: { status: 'up' } } });
    });
  });

  describe('error format', () => {
    it('returns problem+json for an unknown path under the API prefix', async () => {
      const res = await request(app.getHttpServer()).get('/api/v1/does-not-exist').expect(404);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(res.body).toMatchObject({ status: 404, code: 'NOT_FOUND', instance: '/api/v1/does-not-exist' });
      expect(res.body.requestId).toBe(res.headers['x-request-id']);
    });

    it('returns problem+json (not an HTML page) for an unknown path outside the prefix', async () => {
      const res = await request(app.getHttpServer()).get('/nope').expect(404);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(res.body).toMatchObject({ status: 404, code: 'NOT_FOUND', instance: '/nope' });
    });

    it('returns problem+json for a wrong method on a known path', async () => {
      const res = await request(app.getHttpServer()).post('/health').expect(404);
      expect(res.headers['content-type']).toContain('application/problem+json');
    });

    it('reuses a well-formed caller request id and ignores a malformed one', async () => {
      const kept = await request(app.getHttpServer()).get('/health').set('X-Request-Id', 'trace-0001-abcd').expect(200);
      expect(kept.headers['x-request-id']).toBe('trace-0001-abcd');

      const replaced = await request(app.getHttpServer()).get('/health').set('X-Request-Id', '<b>x</b>').expect(200);
      expect(replaced.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    });
  });

  describe('security headers and CORS', () => {
    it('sends hardening headers and does not advertise the framework', async () => {
      const res = await request(app.getHttpServer()).get('/health').expect(200);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['strict-transport-security']).toBeDefined();
      expect(res.headers['content-security-policy']).toBeDefined();
      expect(res.headers['x-powered-by']).toBeUndefined();
    });

    it('allows the configured admin-dashboard origin and no other', async () => {
      const allowed = await request(app.getHttpServer()).get('/health').set('Origin', 'http://localhost:3000');
      expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:3000');

      const denied = await request(app.getHttpServer()).get('/health').set('Origin', 'http://evil.example');
      expect(denied.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('API explorer', () => {
    it('is not mounted unless explicitly enabled (as in production)', async () => {
      await request(app.getHttpServer()).get('/api/docs-json').expect(404);
    });
  });
});

describe('API explorer when enabled (development)', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await createTestApp({ swaggerUi: true });
  });
  afterAll(async () => {
    await app.close();
  });

  it('publishes an OpenAPI document that lists the health endpoints at their real, unprefixed paths', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json').expect(200);
    expect(res.body.openapi).toMatch(/^3\./);
    expect(res.body.info.title).toBe('Tractor Service Platform API');
    expect(Object.keys(res.body.paths)).toEqual(expect.arrayContaining(['/health', '/health/ready']));
    expect(Object.keys(res.body.paths)).not.toContain('/api/v1/health');
  });
});

describe('when the database is unavailable', () => {
  let app: INestApplication;
  const cause = 'connect ECONNREFUSED 127.0.0.1:5433 postgresql://tractor_app:TOPSECRET@127.0.0.1:5433/x';

  beforeAll(async () => {
    app = await createTestApp({ prisma: { $queryRaw: () => Promise.reject(new Error(cause)) } });
  });
  afterAll(async () => {
    await app.close();
  });

  it('readiness answers 503 and names the failing dependency, without leaking connection details', async () => {
    const res = await request(app.getHttpServer()).get('/health/ready').expect(503);
    expect(res.body).toMatchObject({ status: 'error', details: { database: { status: 'down' } } });
    expect(res.text).not.toContain('TOPSECRET');
    expect(res.text).not.toContain('ECONNREFUSED');
    expect(res.text).not.toContain('5433');
  });

  it('liveness still answers 200 (a database outage must not make orchestrators restart the process)', async () => {
    await request(app.getHttpServer()).get('/health').expect(200);
  });
});
