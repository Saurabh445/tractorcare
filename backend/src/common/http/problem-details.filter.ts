import { STATUS_CODES } from 'node:http';
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { redactSecrets } from '../redact.js';
import type { RequestWithId } from './request-id.middleware.js';

/** RFC 9457 "problem details" body. `code` is a stable machine-readable value the apps localise. */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: string;
  detail?: string;
  instance: string;
  requestId?: string;
  errors?: unknown;
  /** Present on 429 responses that know when the caller may try again (also sent as the Retry-After header). */
  retryAfterSeconds?: number;
  /** Small, safe facts a client can act on (e.g. `attemptsLeft`). Only strings, numbers and booleans pass through. */
  context?: Record<string, string | number | boolean>;
}

const DEFAULT_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'UNPROCESSABLE_ENTITY',
  429: 'TOO_MANY_REQUESTS',
  500: 'INTERNAL_ERROR',
  503: 'SERVICE_UNAVAILABLE',
};

/** Terminus (health checks) throws an HttpException whose body is already the standard health report. */
/** Keeps only primitive values, so an error can never smuggle an object graph (or a secret) into a response. */
function safeContext(value: unknown): Record<string, string | number | boolean> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const entries = Object.entries(value).filter(([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean');
  return entries.length > 0 ? (Object.fromEntries(entries) as Record<string, string | number | boolean>) : undefined;
}

function isHealthReport(body: unknown): body is Record<string, unknown> {
  return typeof body === 'object' && body !== null && 'status' in body && 'details' in body;
}

/** body-parser / express errors carry their own HTTP status but are not Nest HttpExceptions. */
function httpErrorStatus(exception: unknown): number | undefined {
  if (typeof exception !== 'object' || exception === null) return undefined;
  const e = exception as { status?: unknown; statusCode?: unknown };
  const status = e.status ?? e.statusCode;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : undefined;
}

const logger = new Logger('Http');

/**
 * Turns any thrown value into the response clients always receive. An unexpected error never leaks internals:
 * the real cause goes to the log (with the request id), not to the caller.
 */
export function sendProblem(exception: unknown, req: RequestWithId, res: Response): void {
  if (res.headersSent) return;

  let status = 500;
  let code: string | undefined;
  let detail: string | undefined;
  let errors: unknown;
  let retryAfterSeconds: number | undefined;
  let context: Record<string, string | number | boolean> | undefined;

  if (exception instanceof HttpException) {
    status = exception.getStatus();
    const body = exception.getResponse();
    if (isHealthReport(body)) {
      res.status(status).json(body);
      return;
    }
    if (typeof body === 'string') {
      detail = body;
    } else if (typeof body === 'object' && body !== null) {
      const b = body as { code?: unknown; message?: unknown; errors?: unknown; retryAfterSeconds?: unknown; context?: unknown };
      if (typeof b.code === 'string') code = b.code;
      if (typeof b.retryAfterSeconds === 'number' && b.retryAfterSeconds > 0) {
        retryAfterSeconds = Math.ceil(b.retryAfterSeconds);
      }
      if (typeof b.message === 'string') detail = b.message;
      else if (Array.isArray(b.message)) detail = b.message.join('; ');
      errors = b.errors;
      context = safeContext(b.context);
    }
  } else {
    const parserStatus = httpErrorStatus(exception);
    if (parserStatus) {
      status = parserStatus;
      detail = STATUS_CODES[status];
    }
  }

  if (status >= 500) {
    const cause = exception instanceof Error ? exception.stack : String(exception);
    logger.error(redactSecrets(`[${req.id ?? '-'}] ${req.method} ${req.originalUrl} -> ${status}\n${cause}`));
    detail = 'An unexpected error occurred. Quote the request id when contacting support.';
  }

  const problem: ProblemDetails = {
    type: 'about:blank',
    title: STATUS_CODES[status] ?? 'Error',
    status,
    code: code ?? DEFAULT_CODES[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR'),
    ...(detail ? { detail } : {}),
    instance: req.originalUrl,
    ...(req.id ? { requestId: req.id } : {}),
    ...(errors !== undefined ? { errors } : {}),
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    ...(context ? { context } : {}),
  };

  if (retryAfterSeconds !== undefined) res.setHeader('Retry-After', String(retryAfterSeconds));
  res.status(status).type('application/problem+json').json(problem);
}

/** Nest hook: every exception raised inside a controller/pipe/guard ends up here. */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    sendProblem(exception, http.getRequest<RequestWithId>(), http.getResponse<Response>());
  }
}
