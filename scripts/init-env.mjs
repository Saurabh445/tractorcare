#!/usr/bin/env node
/**
 * Creates the git-ignored `.env` from `.env.example` with a freshly generated database password filled in
 * everywhere it must appear (POSTGRES_PASSWORD, DATABASE_URL, TEST_DATABASE_URL), so they cannot disagree.
 *
 *   node scripts/init-env.mjs [--out <path>]
 *
 * Never overwrites an existing file and never prints the password.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const outIndex = argv.indexOf('--out');
const target = outIndex >= 0 && argv[outIndex + 1] ? resolve(argv[outIndex + 1]) : join(root, '.env');

const password = randomBytes(24).toString('hex'); // hex: safe inside a URL without encoding
const secret = () => randomBytes(48).toString('hex'); // 96 characters; the backend requires at least 32
const content = readFileSync(join(root, '.env.example'), 'utf8')
  .replace('POSTGRES_PASSWORD=change-me-generate-a-long-random-value', `POSTGRES_PASSWORD=${password}`)
  .replaceAll('tractor_app:change-me@', `tractor_app:${password}@`)
  .replace('JWT_ACCESS_SECRET=change-me-jwt-access-secret', `JWT_ACCESS_SECRET=${secret()}`)
  .replace('TOKEN_HASH_SECRET=change-me-token-hash-secret', `TOKEN_HASH_SECRET=${secret()}`);

if (content.includes('change-me')) {
  console.error('init-env: .env.example no longer matches the placeholders this script replaces; update scripts/init-env.mjs.');
  process.exit(1);
}

try {
  writeFileSync(target, content, { flag: 'wx' }); // 'wx' = fail if the file already exists
} catch (error) {
  if (error.code === 'EEXIST') {
    console.error(`init-env: ${target} already exists; leaving it untouched.`);
    process.exit(1);
  }
  throw error;
}
console.log(`Created ${target} with a generated database password and token secrets (not shown).`);
console.log('To create the first Super Admin, set SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD (12+ characters) in it.');
console.log('Next: npm run db:up');
