/**
 * Safety net for every e2e file: the suite must only ever run against the dedicated *_test database.
 * `npm run test:e2e` points DATABASE_URL there (scripts/dev-run.mjs refuses anything else); this repeats the check
 * so running vitest by hand with the wrong environment fails before touching a database.
 * Never prints the connection string (it contains the password).
 */
export function assertTestDatabase(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL is not set. Run the e2e suite with "npm run test:e2e" so it targets the test database.');
  }
  const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  if (!name.endsWith('_test')) {
    throw new Error(`Refusing to run e2e tests against database "${name}": its name must end with "_test". Use "npm run test:e2e".`);
  }
  return name;
}
