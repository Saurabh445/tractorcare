#!/usr/bin/env node
/**
 * Runs a command with the project's environment.
 *
 *   node scripts/dev-run.mjs [--test-db] <command> [args...]
 *
 * - Loads the root `.env` (real environment variables win over the file).
 * - Disables Prisma's usage telemetry / update checks (project details are not sent to outside services).
 * - `--test-db`: points DATABASE_URL at TEST_DATABASE_URL and sets NODE_ENV=test.
 *   SAFETY: refuses to run unless the database name ends in `_test`, so automated tests can never touch dev data.
 *
 * Used by the npm scripts in backend/package.json. Paths with spaces are fine: we never build a shell string from them.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);

let useTestDb = false;
while (argv[0]?.startsWith('--')) {
  const flag = argv.shift();
  if (flag === '--test-db') useTestDb = true;
  else {
    console.error(`dev-run: unknown flag ${flag}`);
    process.exit(2);
  }
}
if (argv.length === 0) {
  console.error('usage: node scripts/dev-run.mjs [--test-db] <command> [args...]');
  process.exit(2);
}

const envFile = resolve(root, '.env');
const fileEnv = existsSync(envFile) ? parse(readFileSync(envFile)) : {};
const env = {
  ...fileEnv,
  ...process.env,
  CHECKPOINT_DISABLE: '1',
  PRISMA_HIDE_UPDATE_MESSAGE: '1',
};

if (useTestDb) {
  const testUrl = env.TEST_DATABASE_URL;
  if (!testUrl) {
    console.error('dev-run: TEST_DATABASE_URL is not set (see .env.example).');
    process.exit(2);
  }
  const dbName = new URL(testUrl).pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    console.error(`dev-run: refusing to run tests against database "${dbName}" (name must end with "_test").`);
    process.exit(2);
  }
  env.DATABASE_URL = testUrl;
  env.NODE_ENV = 'test';
}

// shell:true is required on Windows to resolve `.cmd` shims (prisma, vitest, tsx). Arguments here are fixed
// strings from package.json, never user input.
const child = spawn(argv.join(' '), { cwd: process.cwd(), env, stdio: 'inherit', shell: true });
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
