#!/usr/bin/env node
/**
 * Runs `flutter analyze` and `flutter test` in the shared package and both apps.
 *
 *   npm run verify:flutter
 *
 * Needs `flutter` on the PATH (on this machine: D:\dev\flutter\bin). Exits non-zero if anything fails.
 */
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const targets = ['packages/tractor_core', 'apps/customer_app', 'apps/mechanic_app'];
const flutter = process.platform === 'win32' ? 'flutter.bat' : 'flutter';

let failed = false;
for (const target of targets) {
  for (const args of [['analyze'], ['test']]) {
    console.log(`\n== ${target}: flutter ${args.join(' ')}`);
    const r = spawnSync(flutter, args, { cwd: join(root, target), stdio: 'inherit', shell: process.platform === 'win32' });
    if (r.error) {
      console.error(`Could not run flutter (${r.error.message}). Is it on your PATH?`);
      process.exit(2);
    }
    if (r.status !== 0) failed = true;
  }
}
console.log(failed ? '\nFlutter checks FAILED' : '\nFlutter checks passed');
process.exit(failed ? 1 : 0);
