import { BadRequestException, ForbiddenException, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { Response } from 'express';
import type { ProblemDetails } from './problem-details.filter.js';
import { sendProblem } from './problem-details.filter.js';
import type { RequestWithId } from './request-id.middleware.js';

function harness(overrides: Partial<RequestWithId> = {}) {
  const req = { id: 'req-12345678', method: 'GET', originalUrl: '/api/v1/things/42', ...overrides } as RequestWithId;
  const res = {
    headersSent: false,
    status: vi.fn().mockReturnThis(),
    type: vi.fn().mockReturnThis(),
    json: vi.fn(),
  };
  return { req, res, response: res as unknown as Response, body: () => res.json.mock.calls[0]?.[0] as ProblemDetails };
}

describe('sendProblem', () => {
  let logged: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('passes small primitive facts through as context, and never objects or arrays', () => {
    const h = harness();
    sendProblem(
      new ForbiddenException({
        code: 'INVALID_COMPLETION_CODE',
        message: 'wrong',
        context: { attemptsLeft: 4, locked: false, hint: 'x', nested: { secret: 'leak' }, list: [1, 2], nothing: null },
      }),
      h.req,
      h.response,
    );
    expect(h.body().context).toEqual({ attemptsLeft: 4, locked: false, hint: 'x' });
    expect(JSON.stringify(h.body())).not.toContain('leak');
  });

  it('omits context entirely when nothing safe remains', () => {
    const h = harness();
    sendProblem(new ForbiddenException({ code: 'X', message: 'y', context: { only: { an: 'object' } } }), h.req, h.response);
    expect(h.body()).not.toHaveProperty('context');
  });

  it('renders an HttpException as application/problem+json with a stable code and the request id', () => {
    const h = harness();
    sendProblem(new NotFoundException('Booking 42 not found'), h.req, h.response);

    expect(h.res.status).toHaveBeenCalledWith(404);
    expect(h.res.type).toHaveBeenCalledWith('application/problem+json');
    expect(h.body()).toEqual({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      code: 'NOT_FOUND',
      detail: 'Booking 42 not found',
      instance: '/api/v1/things/42',
      requestId: 'req-12345678',
    });
    expect(logged).not.toHaveBeenCalled();
  });

  it('keeps an application-supplied code and field errors (validation failures)', () => {
    const h = harness();
    const errors = [{ field: 'phone', messages: ['phone must be a valid phone number'] }];
    sendProblem(new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Request validation failed', errors }), h.req, h.response);

    expect(h.body()).toMatchObject({ status: 400, code: 'VALIDATION_FAILED', detail: 'Request validation failed', errors });
  });

  it('joins an array of messages into one detail line', () => {
    const h = harness();
    sendProblem(new BadRequestException(['a is required', 'b is required']), h.req, h.response);
    expect(h.body().detail).toBe('a is required; b is required');
  });

  it('maps other client errors to their default codes', () => {
    const h = harness();
    sendProblem(new ForbiddenException(), h.req, h.response);
    expect(h.body()).toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });

  it('hides the cause of an unexpected error from the caller but logs it with the request id', () => {
    const h = harness();
    const secret = 'password authentication failed for user "tractor_app" at 127.0.0.1:5433';
    sendProblem(new Error(secret), h.req, h.response);

    expect(h.res.status).toHaveBeenCalledWith(500);
    expect(h.body()).toMatchObject({ status: 500, code: 'INTERNAL_ERROR', requestId: 'req-12345678' });
    expect(JSON.stringify(h.body())).not.toContain('tractor_app');
    expect(JSON.stringify(h.body())).not.toContain('5433');
    expect(logged).toHaveBeenCalledOnce();
    expect(String(logged.mock.calls[0]?.[0])).toContain('req-12345678');
    expect(String(logged.mock.calls[0]?.[0])).toContain(secret);
  });

  it('redacts a password embedded in an error message before logging it', () => {
    const h = harness();
    sendProblem(new Error('failed to connect: postgresql://tractor_app:hunter2@127.0.0.1:5433/db'), h.req, h.response);

    const line = String(logged.mock.calls[0]?.[0]);
    expect(line).toContain('postgresql://tractor_app:***@127.0.0.1:5433/db');
    expect(line).not.toContain('hunter2');
  });

  it('also treats a thrown non-Error value as a 500 without leaking it', () => {
    const h = harness();
    sendProblem('some raw string with internals', h.req, h.response);
    expect(h.body().status).toBe(500);
    expect(JSON.stringify(h.body())).not.toContain('internals');
  });

  it('keeps the status of body-parser style errors (e.g. payload too large) instead of calling them 500', () => {
    const h = harness();
    sendProblem(Object.assign(new Error('request entity too large'), { status: 413 }), h.req, h.response);
    expect(h.body()).toMatchObject({ status: 413, code: 'PAYLOAD_TOO_LARGE', detail: 'Payload Too Large' });
    expect(logged).not.toHaveBeenCalled();
  });

  it('passes a Terminus health report through unchanged (the 503 readiness body)', () => {
    const h = harness();
    const report = { status: 'error', info: {}, error: { database: { status: 'down' } }, details: { database: { status: 'down' } } };
    sendProblem(new ServiceUnavailableException(report), h.req, h.response);

    expect(h.res.status).toHaveBeenCalledWith(503);
    expect(h.res.type).not.toHaveBeenCalled();
    expect(h.body()).toEqual(report);
  });

  it('does nothing when the response has already started', () => {
    const h = harness();
    h.res.headersSent = true;
    sendProblem(new Error('late'), h.req, h.response);
    expect(h.res.status).not.toHaveBeenCalled();
  });

  it('omits requestId when the middleware did not run', () => {
    const h = harness({ id: undefined });
    sendProblem(new NotFoundException(), h.req, h.response);
    expect(h.body()).not.toHaveProperty('requestId');
  });
});
