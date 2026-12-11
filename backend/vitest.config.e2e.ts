import { defineConfig } from 'vitest/config';

// End-to-end / database tests. Run via `npm run test:e2e`, which points DATABASE_URL at the *_test database
// (scripts/dev-run.mjs refuses anything else). Files run one at a time because they share that database.
export default defineConfig({
  test: {
    globals: true,
    root: './',
    include: ['test/**/*.e2e-spec.ts'],
    setupFiles: ['./test/setup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
