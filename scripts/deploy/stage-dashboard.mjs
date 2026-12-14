#!/usr/bin/env node
/**
 * Builds a self-contained copy of the admin dashboard for Vercel.
 *
 * The dashboard imports the design tokens from ../../../packages/design_system and points Next's file tracing at
 * the workspace root. Vercel only receives the folder you deploy, so this copies the dashboard to <out>, puts the
 * tokens file inside it and makes those two paths local. The source tree is not changed.
 *
 *   node scripts/deploy/stage-dashboard.mjs <out-dir>
 *   cd <out-dir> && npx vercel deploy --prod -e BACKEND_URL=https://<api-host>/api/v1
 */
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const out = process.argv[2];
if (!out) {
  console.error('usage: node scripts/deploy/stage-dashboard.mjs <out-dir>');
  process.exit(1);
}
const root = path.resolve(import.meta.dirname, '../..');
const src = path.join(root, 'apps/admin_dashboard');
const dest = path.resolve(out);
if (dest.startsWith(root + path.sep)) {
  console.error('choose an output folder outside the repository');
  process.exit(1);
}

// Keep the Vercel project link (.vercel) between runs; replace everything else.
const keepLink = path.join(dest, '.vercel');
const savedLink = existsSync(keepLink) ? path.join(path.dirname(dest), '.vercel-link-tmp') : null;
if (savedLink) cpSync(keepLink, savedLink, { recursive: true });
rmSync(dest, { recursive: true, force: true });

const skip = new Set(['.next', 'node_modules', 'tsconfig.tsbuildinfo', '.vercel']);
cpSync(src, dest, { recursive: true, filter: (p) => !skip.has(path.basename(p)) });
if (savedLink) {
  cpSync(savedLink, keepLink, { recursive: true });
  rmSync(savedLink, { recursive: true, force: true });
}

const tokensImport = "@import '../../../packages/design_system/generated/tokens.css';";
const cssFile = path.join(dest, 'app/globals.css');
const css = readFileSync(cssFile, 'utf8');
if (!css.includes(tokensImport)) throw new Error('globals.css no longer imports the tokens as expected');
cpSync(path.join(root, 'packages/design_system/generated/tokens.css'), path.join(dest, 'app/design-tokens.css'));
writeFileSync(cssFile, css.replace(tokensImport, "@import './design-tokens.css';"));

const tracing = "outputFileTracingRoot: path.join(import.meta.dirname, '../..'),";
const configFile = path.join(dest, 'next.config.ts');
const config = readFileSync(configFile, 'utf8');
if (!config.includes(tracing)) throw new Error('next.config.ts no longer sets outputFileTracingRoot as expected');
writeFileSync(configFile, config.replace(tracing, 'outputFileTracingRoot: import.meta.dirname,'));

console.log(`staged dashboard in ${dest}`);
