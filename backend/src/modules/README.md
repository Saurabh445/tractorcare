# Backend modules

Each folder here is one business module. Modules own their tables and talk to each other only through the
services they export (see `docs/ARCHITECTURE.md` §6). Layering inside a module: `controller` (HTTP, DTOs, permission
decorators) → `service` (rules, transactions) → Prisma.

| Module | Status | Phase |
|---|---|---|
| `health` | **Done** — `GET /health` (liveness), `GET /health/ready` (database) | 2 |
| `auth` | **Done** — phone OTP sign-in and registration, admin password sign-in, rotating refresh sessions, the access guard, rate limits | 3A |
| `users` | **Done** — Super-Admin-only management of admin roles and admin accounts | 3A |
| `platform-settings` | **Done** — typed, editable settings; public config for the apps | 3A |
| `audit` | **Done** — append-only audit service (same transaction as the change) and `GET /admin/audit-logs` | 3A |
| `services` (catalogue), `customers`, `mechanics`, `files` | Not started | 3B |
| `bookings`, `quotations`, `tractors` | Not started | 3C / 4 |
| `invoices`, `payments`, `settlements`, `analytics` | Not started | 3D |
| `notifications` | Built (M3) | `docs/NOTIFICATIONS.md` |
| `tractor-intelligence` | **Done** — import of the three workbooks (repeatable, verified data protected), tractor profile, spare-parts finder, reminders, admin management; used by all three interfaces | `docs/TRACTOR_INTELLIGENCE.md` |
| `job-records`, `spare-parts`, `reviews`, `complaints` | Not started | 5 / 6 |
| `inventory`, `coupons` | Not started (P2 tier) | later |

**Adding a module:** create `src/modules/<name>/`, register its `Module` in `src/app.module.ts`, add tests beside the
code (`*.spec.ts`) and in `test/` (e2e), run `npm run openapi:export`, and update this table and the docs.
