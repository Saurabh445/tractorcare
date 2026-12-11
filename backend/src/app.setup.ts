import { NotFoundException, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SwaggerModule } from '@nestjs/swagger';
import { raw, type Request, type Response } from 'express';
import helmet from 'helmet';
import { buildOpenApiDocument } from './common/openapi.js';
import { ProblemDetailsFilter, sendProblem } from './common/http/problem-details.filter.js';
import { requestIdMiddleware, type RequestWithId } from './common/http/request-id.middleware.js';
import { createValidationPipe } from './common/http/validation.js';
import { parseCorsOrigins, type EnvironmentVariables } from './config/env.validation.js';

export const API_PREFIX = 'api/v1';

/** Paths that stay outside the versioned prefix: fixed probe URLs for load balancers/orchestrators. */
export const UNVERSIONED_PATHS = ['health', 'health/ready'];

export interface AppSetupOptions {
  /** Serve the interactive API explorer at /api/docs. Never enabled in production. */
  swaggerUi?: boolean;
}

/**
 * Applies everything that makes the app the app (security headers, CORS, validation, error format, prefix).
 * main.ts, the e2e tests and the OpenAPI exporter all call this, so tests exercise the real configuration.
 */
export function configureApp(app: INestApplication, options: AppSetupOptions = {}): void {
  const config = app.get<ConfigService<EnvironmentVariables, true>>(ConfigService);

  app.use(requestIdMiddleware);
  app.use(helmet());
  app.enableCors({
    origin: parseCorsOrigins(config.getOrThrow('CORS_ALLOWED_ORIGINS')),
    credentials: true,
    exposedHeaders: ['X-Request-Id'],
  });
  app.setGlobalPrefix(API_PREFIX, { exclude: UNVERSIONED_PATHS });
  // Pictures are uploaded as the raw request body (Content-Type image/*). The service checks the real bytes, and
  // anything over this limit is refused with 413 before it is buffered in full.
  app.use(raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '6mb' }));
  // The Tractor Intelligence import takes a spreadsheet the same way (the reader enforces its own 5 MB limit on the bytes).
  app.use(raw({ type: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], limit: '6mb' }));
  app.useGlobalPipes(createValidationPipe());
  app.useGlobalFilters(new ProblemDetailsFilter());
  app.enableShutdownHooks();

  if (options.swaggerUi) {
    SwaggerModule.setup('api/docs', app, buildOpenApiDocument(app));
  }
}

/**
 * Initialises the app and closes the one gap Nest leaves: with a global prefix, its own 404 handler only covers
 * `/api/v1/*`, so an unknown path outside it would get Express's HTML page. This fallback must be registered
 * AFTER the routes (hence after init) so it only ever sees requests nothing else answered.
 * Call it instead of `app.init()`; `app.listen()` afterwards is fine (init is idempotent).
 */
export async function initializeApp(app: INestApplication): Promise<void> {
  await app.init();
  app.use((req: Request, res: Response) => {
    sendProblem(new NotFoundException(`Cannot ${req.method} ${req.originalUrl}`), req as RequestWithId, res);
  });
}
