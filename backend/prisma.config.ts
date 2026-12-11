import { resolve } from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Prisma 7 does not read .env by itself. The npm scripts (scripts/dev-run.mjs) already load the root .env;
// this fallback keeps a bare `npx prisma ...` from the backend folder working too.
if (!process.env.DATABASE_URL) {
  loadDotenv({ path: resolve(process.cwd(), '..', '.env'), quiet: true });
}

// All paths are relative to this file (backend/). The schema and migrations live in /database so the
// database is a first-class part of the monorepo (see docs/ARCHITECTURE.md §4).
export default defineConfig({
  schema: '../database/schema',
  migrations: {
    path: '../database/migrations',
    seed: 'tsx ../database/seeds/index.ts',
  },
  datasource: {
    url: process.env.DATABASE_URL,
  },
});
