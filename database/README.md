# Database

PostgreSQL 16 in Docker (host port 5433), managed with Prisma 7. Design and rationale: `docs/DATABASE_DESIGN.md`.

| Path | What |
|---|---|
| `schema/*.prisma` | **source of truth** for tables, one file per domain (59 models, 39 enums) |
| `migrations/` | applied in timestamp order: `extensions`, then the Prisma-generated `baseline_schema`, then the hand-written `constraints_and_triggers` |
| `seeds/` | reference data (13 service categories, brands, time slots, provisional settings); safe to re-run |
| `documentation/` | pointer to the design document |

Prisma cannot express CHECK constraints, partial indexes, the double-booking exclusion constraint or triggers, so they live in the hand-written migration.
`backend/test/db-constraints.e2e-spec.ts` tries to violate every one of them and expects PostgreSQL to refuse.

Workflow and safety rules: `docs/DEVELOPER_SETUP.md` ("Changing the database", "Never run these").
