import type { Response } from 'express';
import { requestIdMiddleware, type RequestWithId } from './request-id.middleware.js';

function run(inbound?: string) {
  const req = { header: (name: string) => (name.toLowerCase() === 'x-request-id' ? inbound : undefined) } as unknown as RequestWithId;
  const setHeader = vi.fn();
  const res = { setHeader } as unknown as Response;
  const next = vi.fn();
  requestIdMiddleware(req, res, next);
  return { req, setHeader, next };
}

describe('requestIdMiddleware', () => {
  it('generates a UUID when the caller sends none, and echoes it in the response header', () => {
    const { req, setHeader, next } = run();
    expect(req.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(setHeader).toHaveBeenCalledWith('X-Request-Id', req.id);
    expect(next).toHaveBeenCalledOnce();
  });

  it('keeps a well-formed caller id so a request can be traced across systems', () => {
    expect(run('trace-abc_123.XYZ').req.id).toBe('trace-abc_123.XYZ');
  });

  it.each([
    ['too short', 'abc'],
    ['too long', 'a'.repeat(65)],
    ['markup', '<script>alert(1)</script>'],
    ['spaces', 'has spaces in it'],
    ['log-injection attempt', 'abcdefgh\r\nSet-Cookie: x=1'],
  ])('replaces an unsafe caller id (%s)', (_label, bad) => {
    const { req } = run(bad);
    expect(req.id).not.toBe(bad);
    expect(req.id).toMatch(/^[0-9a-f-]{36}$/);
  });
});
