import 'reflect-metadata';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { buildOpenApiDocument } from './common/openapi.js';

/**
 * Writes the API contract to packages/api_contracts/openapi.json (committed). Generated clients for the admin
 * dashboard and the Flutter apps are derived from that file. Run: `npm run openapi:export` (needs the database up).
 */
const app = await NestFactory.create(AppModule, { logger: ['error', 'warn'] });
configureApp(app);
const document = buildOpenApiDocument(app);

const target = fileURLToPath(new URL('../../packages/api_contracts/openapi.json', import.meta.url));
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, `${JSON.stringify(document, null, 2)}\n`);
await app.close();

console.log(`OpenAPI contract written: ${target}`);
