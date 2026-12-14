# Developer setup

How to run the TractorMitra backend and database on a Windows machine. Everything here has been run and verified. To run
the admin dashboard and the two Flutter apps as well, see `docs/APPS_AND_INTEGRATION.md`.

Extra tools for the interfaces: Flutter 3.50 (this machine: `D:devlutterin` on PATH), Android Studio's SDK on `D:`
(`D:AndroidSdk`, NDK 28.2.13676358), and set `GRADLE_USER_HOME` to a folder on `D:` before any Android build so
Gradle's multi-gigabyte cache does not fill `C:`.

## Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Node.js | 22.18 or newer (developed on 24.16) | includes npm |
| Docker Desktop | running | only used for PostgreSQL |
| Git | any recent | **local only**; nothing is pushed anywhere without explicit approval |

The project path may contain spaces (`D:\tractor app`); every script handles that.

## First-time setup

Run from the repository root.

```powershell
npm install               # installs the backend workspace
npm run setup:env         # creates .env with a generated database password and token secrets (never shown, never overwritten)
npm run db:up             # starts PostgreSQL in Docker on 127.0.0.1:5433 and creates both databases
npm run db:generate       # generates the Prisma client
npm run db:deploy         # applies the migrations to tractor_platform
npm run db:test:prepare   # applies the migrations to tractor_platform_test
npm run db:seed           # loads reference data into tractor_platform (safe to repeat)
npm run db:seed:tractors   # the verified tractor catalogue (official-source specifications)
npm run db:seed:intelligence   # the three Tractor Intelligence workbooks (brands and models, oil and coolant, filters); safe to repeat
# edit .env: set SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD (12+ characters) to get a first admin login
npm run dev:backend       # API on http://127.0.0.1:3001; creates the Super Admin on first start
```

The Super Admin is created once, only while none exists, and the password is never reset from `.env`. Remove
`SUPER_ADMIN_PASSWORD` from `.env` afterwards. Sign-in flows, roles and the security rules: `docs/AUTH_AND_ACCESS.md`.

Then check it:

| URL | Expect |
|---|---|
| <http://127.0.0.1:3001/health> | `200`, `{"status":"ok", ...}` (liveness: the process is up) |
| <http://127.0.0.1:3001/health/ready> | `200` when the database answers, `503` when it does not (readiness) |
| <http://127.0.0.1:3001/api/docs> | interactive API explorer (development only; never served in production) |

## Daily commands

| Command | What it does |
|---|---|
| `npm run dev:backend` | backend with auto-reload |
| `npm run db:up` / `npm run db:stop` | start / stop the PostgreSQL container (data is kept) |
| `npm run db:logs` | follow PostgreSQL logs |
| `npm run db:migrate` | create **and apply** a new migration after editing `database/schema/*.prisma` (see "Changing the database") |
| `npm run db:status` | which migrations are applied |
| `npm run db:diff` | read-only: is the live database identical to the Prisma schema? exit 0 = yes |
| `npm run db:seed` | insert missing reference data; never overwrites an admin's edits |
| `npm run db:seed:intelligence [-- --dry-run]` | load the three workbooks in `database/seeds/data/tractor-intelligence/`; repeatable, never deletes, never changes a verified record. `--dry-run` reports and rolls back (`docs/TRACTOR_INTELLIGENCE.md` §5) |
| `npm test` | unit tests (no database) |
| `npm run test:e2e` | end-to-end and database-constraint tests, always against `tractor_platform_test` |
| `npm run lint` · `typecheck` · `build` | static checks and compilation |
| `npm run check:schema` | Prisma naming rules (snake_case `@@map` / `@map`) |
| `npm run tokens:build` / `tokens:check` | regenerate / verify the design tokens |
| `npm run openapi:export` | rewrite `packages/api_contracts/openapi.json` from the code |
| **`npm run verify`** | **everything above in one go. Run it before you consider a change finished.** |

## Where things are

| | |
|---|---|
| Backend (NestJS) | `backend/` (`src/modules/<name>/` per business module) |
| Database schema | `database/schema/*.prisma` (source of truth), `database/migrations/`, `database/seeds/` |
| Environment | `.env` (git-ignored); every variable is documented in `.env.example` |
| Design system | `packages/design_system/` (see `docs/DESIGN_SYSTEM.md`) |
| API contract | `packages/api_contracts/openapi.json` (generated) |
| Design documents | `docs/ARCHITECTURE.md`, `docs/DATABASE_DESIGN.md`, `docs/AUTH_AND_ACCESS.md`, `docs/PLACEHOLDERS.md` |

## Databases

One PostgreSQL 16 container (`tractorcare-postgres`, volume `tractorcare_pgdata`) on **host port 5433**:

| Database | Used for |
|---|---|
| `tractor_platform` | development |
| `tractor_platform_test` | automated tests; the name must end in `_test`, and `scripts/dev-run.mjs` refuses to run tests against anything else |

Port **5432** on this machine is a different project's native PostgreSQL service. This project never connects to it.

Two older databases, `tractor_dev` and `tractor_test`, were created before the names were settled. They are kept
untouched and unused; they are dropped only on an explicit instruction.

## Changing the database

1. Edit the Prisma files in `database/schema/`.
2. `npm run db:migrate -- --name <what_changed>` creates and applies a migration to `tractor_platform`.
3. Things Prisma cannot express (CHECK constraints, partial indexes, triggers, exclusion constraints) go in a
   **hand-written** migration with a timestamp *later* than the one it depends on. Never put them in a file Prisma
   will regenerate.
4. `npm run db:test:prepare`, then `npm run verify`. The constraint tests in `backend/test/db-constraints.e2e-spec.ts`
   must be extended for every new guarantee, and their inventory counts updated.

Use `db:diff`, not `db:migrate`, to *check* for drift: `migrate dev` silently writes and applies a migration when it
finds any.

## Never run these

They destroy data, and this project's rule is that they need your explicit, informed approval each time:

- `prisma migrate reset` · `DROP DATABASE` · `docker compose down -v` · `docker volume rm` · `docker system prune`
- anything that stops, edits or connects to the native PostgreSQL service on 5432 or the Medico project

`npm run db:stop` is the safe way to stop the database. There is deliberately no `db:down` script.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `docker` / `node` / `npm` "not recognized" right after installing something | The terminal has a stale PATH. Open a new terminal. |
| `npm run db:up` fails immediately | Docker Desktop is not running, or `.env` is missing: run `npm run setup:env`. |
| Backend exits with `Invalid environment configuration` | A required variable is missing or malformed; the message names it (never its value). Compare `.env` to `.env.example`. After pulling Phase 3A, an older `.env` lacks `AUTH_MODE`, `DEV_OTP_CODE`, `JWT_ACCESS_SECRET` and `TOKEN_HASH_SECRET`. |
| `No Super Admin exists` warning at start | Set `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD` in `.env` and restart. |
| `npm run test:e2e` leaves accounts in `tractor_platform_test` | Expected. Audit rows can never be deleted, so the users they reference stay; tests use unique phones and emails and only read their own rows. |
| `/health/ready` returns 503 | The database is not reachable. `docker ps`, then `npm run db:up`. The API recovers by itself once it is back. |
| `P1000` / authentication failed | `.env` passwords disagree. `POSTGRES_PASSWORD` and the two URLs must match, and `POSTGRES_PASSWORD` is only read when the volume is first created. |
| Port 3001 or 5433 already in use | Another process owns it. Change `BACKEND_PORT` / `POSTGRES_PORT` in `.env` (and `DATABASE_URL`). |

## Known `npm audit` findings (checked 2026-12-08)

`npm audit` reports 5 findings (3 high, 2 low), all in development tools that are not part of what runs in production:

| Package | Pulled in by | Why it is not acted on now |
|---|---|---|
| `effect` (ReDoS in `Schema.TemplateLiteral`) and the chain `@prisma/config` → `prisma` | the Prisma command-line tool used for migrations | the CLI never parses untrusted input; the suggested "fix" downgrades Prisma to 6.12, a breaking change that would drop features we use |
| `minimatch` (cache-key weighting) and `@nestjs/cli` | the Nest build tool | build-time only, no untrusted patterns; the suggested "fix" is a breaking CLI change |

Do not run `npm audit fix --force`. Re-check after the next Prisma and Nest CLI releases, and again before launch.
