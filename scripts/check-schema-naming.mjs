#!/usr/bin/env node
/**
 * Lints database/schema/*.prisma against the project's naming rules (docs/DATABASE_DESIGN.md §1):
 *   - every model has @@map("snake_case_plural")      -> tables are snake_case
 *   - every enum has @@map("snake_case")
 *   - every scalar/enum field whose Prisma name contains an upper-case letter has @map("snake_case")
 *     -> columns are snake_case while TypeScript keeps camelCase
 *
 * Run: npm run check:schema   (exit code 1 on any violation)
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const schemaDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'database', 'schema');
const files = readdirSync(schemaDir).filter((f) => f.endsWith('.prisma'));

const modelNames = new Set();
const sources = files.map((f) => ({ file: f, text: readFileSync(join(schemaDir, f), 'utf8') }));
for (const { text } of sources) {
  for (const m of text.matchAll(/^model\s+(\w+)\s*\{/gm)) modelNames.add(m[1]);
}

const problems = [];
const snake = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

for (const { file, text } of sources) {
  const blocks = [...text.matchAll(/^(model|enum)\s+(\w+)\s*\{([\s\S]*?)^\}/gm)];
  for (const [, kind, name, body] of blocks) {
    if (!/@@map\("[a-z0-9_]+"\)/.test(body)) problems.push(`${file}: ${kind} ${name} has no snake_case @@map`);
    if (kind !== 'model') continue;
    for (const raw of body.split('\n')) {
      const line = raw.trim();
      if (!line || line.startsWith('//') || line.startsWith('@@')) continue;
      const [field, type] = line.split(/\s+/);
      if (!field || !type) continue;
      const bare = type.replace(/[?\[\]]/g, '');
      const isRelation = line.includes('@relation(') || modelNames.has(bare) || type.endsWith('[]');
      if (isRelation) continue;
      if (/[A-Z]/.test(field)) {
        const m = line.match(/@map\("([a-z0-9_]+)"\)/);
        if (!m) problems.push(`${file}: ${name}.${field} needs @map("${snake(field)}")`);
        else if (m[1] !== snake(field)) problems.push(`${file}: ${name}.${field} maps to "${m[1]}", expected "${snake(field)}"`);
      }
    }
  }
}

if (problems.length) {
  console.error(`Schema naming check FAILED (${problems.length}):\n - ${problems.join('\n - ')}`);
  process.exit(1);
}
console.log(`Schema naming check passed: ${modelNames.size} models in ${files.length} files.`);
