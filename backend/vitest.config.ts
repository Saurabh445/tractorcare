import { defineConfig } from 'vitest/config';

// Unit tests: pure logic and in-memory Nest modules. They never touch a database.
export default defineConfig({
  test: {
    globals: true,
    root: './',
    include: ['src/**/*.spec.ts'],
    setupFiles: ['./test/setup.ts'],
  },
});
