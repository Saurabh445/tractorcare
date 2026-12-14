# Tractor Service Platform — Architecture

> **STATUS: APPROVED (Phase 1). Updated at the end of Phase 2 to match what was built.**
> The owner approved decisions D1–D9 (§15). Phase 2 (foundation) is built and verified; where the implementation
> differs from the original proposal, the text says so. Facts about the machine and package versions were verified on
> **2026-12-07**; anything not verified is labelled as such.

Companion documents: [`DATABASE_DESIGN.md`](DATABASE_DESIGN.md) (tables, relationships, constraints) and
[`INSTALLATION_REPORT.md`](INSTALLATION_REPORT.md) (machine setup log).

---

## 1. What we are building

A marketplace that connects **tractor owners** with **independent local mechanics**. The company is the
platform operator: it onboards and verifies mechanics, owns the service catalogue and prices, allocates
bookings, records every payment, takes a configurable commission and settles with mechanics.

Three interfaces, **one backend, one database**:

```
 ┌─────────────────┐   ┌─────────────────┐   ┌──────────────────────┐
 │  Customer app   │   │  Mechanic app   │   │   Admin dashboard    │
 │  Flutter        │   │  Flutter        │   │   Next.js + Tailwind │
 └────────┬────────┘   └────────┬────────┘   └──────────┬───────────┘
          │  REST /api/v1 + Socket.IO (events)           │ (via Next server; cookie session)
          └──────────────────────┬───────────────────────┘
                        ┌────────▼─────────┐
                        │  NestJS backend  │  validation · RBAC · state machines · pricing
                        │  (modular        │  commission · audit · realtime · files
                        │   monolith)      │
                        └────────┬─────────┘
                                 │ Prisma
                        ┌────────▼─────────┐        ┌───────────────────┐
                        │   PostgreSQL 16  │        │ ./storage (local) │ → S3-compatible later
                        └──────────────────┘        └───────────────────┘
```

**Why a modular monolith, not microservices:** one small team, one database, money flows that must be
transactional. Modules have strict boundaries (§6.2) so they can be split later if ever needed.

---

## 2. Environment baseline (verified)

| Item | Value | Source |
|---|---|---|
| Project root | `D:\tractor app` (note the **space** — see Risk R1) | owner decision |
| OS / RAM | Windows 11, 15.7 GB (≈4 GB free at time of check) | verified |
| Free disk | C: ≈14 GB (**keep off C:**), D: ≈106 GB | verified |
| Node / npm | 24.16.0 / 11.13.0 | verified |
| NestJS CLI | 12.0.15 | verified |
| Flutter / Dart | 3.50.2 / 3.14.2 at `D:\dev\flutter` | verified (explicit path) |
| Docker Desktop | 4.101.0, WSL2 backend, data on D: | installation report (exe present at `D:\Docker\app\resources\bin`; daemon not re-tested this session) |
| Android | Studio, SDK 36, AVD `tractor_pixel_api36` on D: | installation report |
| Native Postgres (other project) | port **5432**, Windows service — **never touch** | verified listening |
| Medico project / `medico-ubuntu` WSL | **never touch** | owner rule |

### Ports

| Service | Where | Port |
|---|---|---|
| Backend API | host | **3001** |
| Admin dashboard | host | **3000** |
| Tractor Postgres | host `127.0.0.1` → container | **5433** → 5432 |
| Android emulator → host | emulator only | `10.0.2.2` (e.g. `http://10.0.2.2:3001`) |

### Caveat: stale `PATH` in already-open terminals
Terminals/IDEs opened **before** the install keep the old `PATH`. Example found during this review: `flutter`
resolved to the old 3.44.0 copy in `Downloads` and `docker` was not found, although the machine `PATH` is
correct. **Restart VS Code / terminals / Claude Code** (or log out and in) before Phase 2.

---

## 3. Technology stack and pinned versions

Versions are what the registries reported on 2026-12-07. Phase 2 pins them in lockfiles; we do not use
floating `latest`.

| Layer | Choice | Version | Notes |
|---|---|---|---|
| Backend | NestJS + TypeScript, REST, Socket.IO | `@nestjs/core` 12.6.x | Node 24 supported (`>=20`) |
| ORM | Prisma | **7.10.1 (stable)** | ⚠ npm `latest` currently points to `8.0.0-rc.40` (a release candidate). **Always install with an explicit version.** |
| DB | PostgreSQL | 16 (Docker `postgres:16`) | Matches the other native install; widely available as managed service |
| Admin | Next.js (App Router) + React + Tailwind | 16.5 / 19.3 / 4.3 | TanStack Query 5, TanStack Table, Recharts 3 |
| Mobile | Flutter / Dart, Material 3 | 3.50.2 / 3.14.2 | Dart pub workspace |
| TypeScript | **6.0.3 (pinned)** | 7.0.2 is `latest` | Decided in the Phase 2 spike. TS 7 is rejected for now: `@nestjs/swagger`'s peer range is `^5.5 \|\| ^6`, so 7 would break the API-contract generator. Revisit when Nest's ecosystem supports it |
| Passwords | scrypt (Node `crypto`) | built in | Admin accounts only (customers/mechanics use OTP). Chosen over argon2 in Phase 3A: no native module to build on Windows, parameters are stored in each hash so they can be raised later |
| Tokens | `jose` | 6.3.x | Access JWTs (HS256). Refresh tokens are opaque random values, not JWTs |
| Rate limiting | `@nestjs/throttler` | 6.8.x | In-memory, per instance (see `docs/AUTH_AND_ACCESS.md`) |
| OpenAPI | `@nestjs/swagger` | 12.1.x | Source of truth for API contract (§6.5) |
| Scheduling | `@nestjs/schedule` | 12.0.x | Offer expiry sweeper etc. No Redis in v1 |
| Infra | Docker Compose | v5.8 | **Only Postgres runs in Docker in dev** (RAM) |

Flutter packages (chosen now, versions resolved by `flutter pub add` in Phase 2): `flutter_riverpod`, `go_router`,
`dio`, `freezed` + `json_serializable`, `flutter_secure_storage`, `geolocator`, `image_picker`, `url_launcher`,
`intl` (ARB localisation).

---

## 4. Monorepo layout

Follows your recommended structure. Additions are marked `+`.

```
D:\tractor app
├── apps/
│   ├── customer_app/            Flutter — tractor owners
│   ├── mechanic_app/            Flutter — mechanics / service providers
│   └── admin_dashboard/         Next.js — company control panel
├── backend/
│   └── src/
│       ├── modules/             auth users customers mechanics tractors services bookings quotations
│       │                        spare-parts inventory job-records invoices payments settlements
│       │                        notifications reviews analytics
│       │                        + complaints  + files  + coupons  + audit  + platform-settings
│       ├── common/              guards, decorators, filters, interceptors, pagination, money, state-machine
│       └── config/              typed env config (validated at boot)
├── packages/
│   ├── api_contracts/           openapi.json (generated, committed) + generated TS types for the admin
│   ├── shared_models/           Dart: DTO models + API client shared by both Flutter apps
│   └── design_system/       +   Flutter: Material 3 theme, tokens, reusable widgets
├── database/
│   ├── schema/                  Prisma schema, split per domain (multi-file)
│   ├── migrations/              Prisma migrations + hand-written SQL (CHECKs, triggers, sequences)
│   ├── seeds/                   reference/ (always)   demo/ (opt-in, labelled DEMO)
│   └── documentation/           ERD exports, data dictionary
├── infrastructure/
│   ├── docker/                  docker-compose.dev.yml, Dockerfiles
│   └── deployment/              placeholder until a hosting decision is made
├── docs/                        ARCHITECTURE, DATABASE_DESIGN, CUSTOMER_APP, MECHANIC_APP, ADMIN_DASHBOARD,
│                                PAYMENT_WORKFLOW, API_DOCUMENTATION, DEVELOPER_SETUP + PLACEHOLDERS.md
├── scripts/                 +   dev helpers (db reset, seed, doctor)  — PowerShell + Node, quoted paths
├── storage/                 +   local uploaded files (git-ignored; swapped for S3-compatible later)
├── tests/                       cross-app end-to-end journeys (module tests live beside their code)
├── README.md                    entry point for a new engineer (written in Phase 2)
├── .env.example                 every variable documented; real `.env` is git-ignored
└── package.json                 npm workspaces: backend, apps/admin_dashboard, packages/api_contracts
```

**Dependency rules** (enforced by lint rules in Phase 2):
apps → packages → nothing. `backend` never imports from `apps`. Backend modules talk to each other only through
exported service interfaces, never by reaching into another module's tables.

**Tooling:** npm workspaces for the TypeScript side; Dart **pub workspace** for the Flutter side. No Nx/Turborepo
yet — extra moving parts on a 16 GB machine; revisit if build times hurt.

**Database location [DECISION D2]:** Prisma's convention is `prisma/` next to the backend. We put the schema and
migrations under `database/` as you specified and point Prisma at them. This is **to be verified in the Phase 2
spike**; fallback is `backend/prisma/` with `database/` keeping docs, SQL and seeds.

---

## 5. Conventions that apply everywhere

| Topic | Rule |
|---|---|
| API | Base path `/api/v1`. JSON. Errors are `application/problem+json` with a stable machine `code` (apps localise the message). |
| IDs | UUID v7 (time-ordered, better index locality). Human-readable numbers where people quote them: `BK-000123`, `INV/2026-27/000045`. |
| Money | `NUMERIC(12,2)` in DB. **Strings** on the wire (`"1180.00"`). `Prisma.Decimal` (decimal.js) in the backend; integer paise in Dart. **Never float.** Rounding: half-up to 2 dp **per line item**, then summed. |
| Time | `timestamptz`, UTC in storage and API, ISO-8601. Display in `Asia/Kolkata` (platform setting). |
| Pagination | Admin tables: `page/pageSize` + total. Mobile lists: cursor. |
| Idempotency | `Idempotency-Key` header on booking creation, payments, and upload commits. Rural connectivity is flaky; retries must be safe. |
| Naming | DB `snake_case`; TS `camelCase`/`PascalCase`; Dart per Effective Dart; endpoints plural nouns. |
| Placeholders | Anything not truly functional is **visibly labelled** in the UI and listed in `docs/PLACEHOLDERS.md` (your rules 7–8). No dead buttons that look finished. |

---

## 6. Backend architecture

### 6.1 Layering inside every module
`controller` (HTTP, DTO validation, permission decorator) → `service` (business rules, transactions) →
`repository`/Prisma (data). State changes go through the service only; controllers contain no logic.

### 6.2 Module map

| Module | Owns |
|---|---|
| `auth` | OTP login, admin password login, JWT access/refresh, sessions |
| `users` | base identity, status, RBAC roles/permissions |
| `customers`, `mechanics` | profiles; mechanic KYC, approval, availability, service areas, payout account |
| `tractors` | brands/models, customer tractors, documents, engine hours |
| `services` | categories, services, pricing, model applicability, time slots |
| `bookings` | booking lifecycle, **dispatch/assignment**, cancellation/reschedule policy |
| `quotations` | standard/custom/additional-work quotations, revisions, approvals |
| `job-records` | execution: arrival, activities, photos, completion + customer acknowledgement |
| `spare-parts`, `inventory` | part catalogue, suppliers, stock, purchase records, **parts usage integrity** |
| `invoices` | invoice builder (server-side only), numbering, snapshots |
| `payments` | cash recording, simulated online payments, refunds, `PaymentProvider` interface |
| `settlements` | commission rules, ledger, settlement runs |
| `coupons`, `reviews`, `complaints`, `notifications`, `analytics` | as named |
| `files` | upload, MIME/size checks, sensitivity classes, authorised download |
| `audit` | `AuditService.record(tx, …)` — called **inside the same DB transaction** as the change |
| `platform-settings` | commission defaults, offer TTL, cancellation policy, slots, tax rates |

### 6.3 Cross-cutting
- **Config:** typed, validated at boot; the app refuses to start with missing/invalid env. Dev-only switches
  (`AUTH_MODE=dev`, `PAYMENTS_MODE=simulated`) **abort startup when `NODE_ENV=production`**.
- **Validation:** `class-validator` DTOs on every input (works with the OpenAPI plugin that generates the contract). Unknown fields rejected.
- **AuthN:** access JWT (15 min) + rotating refresh token (30 days, stored hashed, per-device session, revocable). Suspension revokes sessions and is re-checked on **every** request. *Built in Phase 3A; details, flows and the security parameters are in `docs/AUTH_AND_ACCESS.md`.*
- **AuthZ:** coarse role (`CUSTOMER | MECHANIC | ADMIN | SUPER_ADMIN`) + fine permissions for admins (`mechanics.approve`, `settlements.run`, `catalogue.write`, …). **Ownership checks live in services** (a customer can only load their own rows); every module ships e2e tests proving "customer A cannot read customer B".
- **Rate limiting:** `@nestjs/throttler` (a flood guard per IP for the whole API, and a strict per-IP-per-account limit on login, code and registration endpoints), plus database-backed OTP limits per phone (30 s resend cooldown, 5 codes per hour, 5 wrong guesses per code).
- **Realtime:** Socket.IO, one room per user. Events (`offer.new`, `booking.updated`, `quotation.sent`, …) are **also written to `notifications`**, so the apps are correct after a reconnect by refetching — WebSocket is an optimisation, not the source of truth. Push notifications (FCM) are a labelled placeholder.
- **Files:** `StorageProvider` interface; `LocalDiskStorage` in dev. Sensitivity classes: `PUBLIC_MEDIA`, `PRIVATE`, `SENSITIVE_ID`. Nothing is served statically; downloads go through authorised endpoints. Magic-byte MIME sniffing, size caps (images 10 MB, video 50 MB — tunable).
- **Background work:** `@nestjs/schedule` with a Postgres advisory lock so only one instance sweeps (offer expiry, quote expiry, stale availability). Move to a queue only when needed.
- **Observability:** every request gets an `X-Request-Id` (a safe caller-supplied one is kept), echoed in the response and in every error body and error log line. Logging uses Nest's logger with passwords redacted from anything logged from a caught error. Structured JSON logging (pino) is deferred until there is a log pipeline to feed. `GET /health` (liveness, touches no dependency) and `GET /health/ready` (checks the DB with a 2 s timeout; `503` when down, recovers by itself) sit **outside** the `/api/v1` prefix because probes use fixed paths.
- **Errors:** one format everywhere, `application/problem+json` (RFC 9457) with a stable `code`, the `requestId`, and for validation failures a flat `errors: [{field, messages}]` list. An unexpected error returns a generic message; the real cause goes only to the log.
- **Audit:** business audit trail (`audit_logs`, append-only) is separate from application logs.

### 6.4 Never trust the client with money
Clients send **IDs and quantities**, never totals, taxes, discounts or commission. A pure, unit-tested
`PricingService` computes everything. The one client-supplied price is a mechanic's **proposed** part/labour
price: it is stored as a *proposal*, range-checked against the catalogue reference, and **cannot appear on a bill
until approved** (§7.3).

### 6.5 API contract
NestJS generates `openapi.json` → committed to `packages/api_contracts/` → TS types generated for the admin.
For Dart, Phase 2 spike compares (a) a generator (`openapi-generator` dart-dio / `swagger_parser`) against
(b) hand-written Dio repositories + `freezed` models in `shared_models` guarded by a contract test. Pick whichever
is less brittle; the contract file is the arbiter either way.

---

## 7. Core domain rules

### 7.1 Booking state machine
`bookings.status` is the **single source of truth** for lifecycle. `job_records` stores execution detail and
`job_status_history` logs **every** transition (who, when, why). Payment status is tracked separately on
invoices/payments, because service completion and payment are different events.

```mermaid
stateDiagram-v2
    [*] --> REQUESTED
    REQUESTED --> UNDER_REVIEW: custom request
    REQUESTED --> SEARCHING: standard booking confirmed
    UNDER_REVIEW --> QUOTE_SENT: admin sends quotation
    QUOTE_SENT --> SEARCHING: customer approves
    QUOTE_SENT --> CANCELLED: rejected or expired
    SEARCHING --> ASSIGNED: mechanic accepts or admin assigns
    SEARCHING --> UNASSIGNED: all offers expired
    UNASSIGNED --> SEARCHING: admin re-dispatches
    ASSIGNED --> SEARCHING: mechanic withdraws or admin reassigns
    ASSIGNED --> EN_ROUTE
    EN_ROUTE --> ARRIVED
    ARRIVED --> IN_PROGRESS
    IN_PROGRESS --> AWAITING_APPROVAL: additional work submitted
    AWAITING_APPROVAL --> IN_PROGRESS: customer decides
    IN_PROGRESS --> COMPLETION_PENDING: mechanic submits completion
    COMPLETION_PENDING --> COMPLETED: customer acknowledges
    COMPLETED --> [*]
    CANCELLED --> [*]
```
Cancellation is allowed from any state before `IN_PROGRESS`, subject to the cancellation policy (§7.7).
Transitions live in one table (`from → to, allowed actors, guard`) in code; an illegal transition is a 409 and a
unit test, never a silent update. Bookings carry a `version` column (optimistic locking) so two admins or an admin
and a mechanic cannot overwrite each other.

### 7.2 Quotations and revisions

| Kind | Created by | Approval |
|---|---|---|
| `STANDARD` | system, from `service_pricing` at booking time (prices snapshotted) | customer's booking confirmation |
| `CUSTOM` | admin, after reviewing the request and consulting a mechanic | customer must approve **before** dispatch |
| `ADDITIONAL_WORK` | mechanic, during the job | customer must approve before that work proceeds |

A quotation is **immutable once sent**. Changing a `SENT`/`REJECTED` quotation creates a new row (`revision_no + 1`)
and marks the old one `SUPERSEDED`. **An `APPROVED` quotation is never edited or superseded** — a change of scope is
a new `ADDITIONAL_WORK` quotation, so the approved baseline always stays on record. Each customer decision stores
who, when, device/IP and a **hash of the exact quotation content** approved. Statuses:
`DRAFT → SENT → APPROVED | REJECTED | EXPIRED | SUPERSEDED`.

**Emergency exception [DECISION D5]:** if `booking.is_emergency` and the mechanic documents a safety reason with
photos and the extra cost is under a configurable cap, work may proceed as `EMERGENCY_UNAPPROVED`: the customer is
notified immediately, it lands in an admin review queue, and the customer can dispute it. Outside this narrow case
no unapproved work is billable.

### 7.3 Parts integrity — nothing silently reaches the bill
Each `parts_usage` row has a status: `PROPOSED → APPROVED → INSTALLED` (or `REJECTED` / `FLAGGED`). The invoice
builder includes **only** rows whose `approval_basis` is `QUOTATION`, `ADDITIONAL_APPROVAL` or
`EMERGENCY_OVERRIDE`. A part a mechanic adds on the fly with no approval is stored (we record *every* part) but
is shown as **"not billable — needs approval"** to mechanic and admin and is excluded from the invoice. Prices far
from the catalogue reference are `FLAGGED` for admin review, not accepted silently. Purchase-invoice photos are
evidence attached to the usage row.

### 7.4 Dispatch (who gets the job)
1. **Eligible** = mechanic `APPROVED` + account `ACTIVE` + **availability ON (server-side flag)** + has the service
   category skill + job location inside a service area + no overlapping accepted job in that time window.
2. Offer to the **N nearest** eligible mechanics (haversine on lat/lng; PostGIS is a later upgrade). Each offer is a
   `booking_assignments` row with `expires_at` (TTL from platform settings).
3. **First accept wins:** accept is one atomic transaction (`UPDATE … WHERE status='OFFERED' AND expires_at>now()`
   guarded by the booking row lock). Losers' offers become `CANCELLED`.
4. Sweeper expires stale offers; if none accepted → `UNASSIGNED` → appears in the admin queue.
5. Admin can **always** assign/reassign manually. Double booking is prevented at the database level (exclusion
   constraint on mechanic + time range, see DATABASE_DESIGN §6).

Availability is a column on `mechanics`, changed only through the API; offers are rejected server-side if it is OFF,
so a stale app screen cannot receive work.

### 7.5 Job completion
The mechanic must submit: all services done, parts installed, work photos, engine-hours reading, and the customer's
**completion code** (a short code the customer reads out from their app — simple for rural users and strong proof
of acknowledgement; fixed code in dev mode). Only then → `COMPLETION_PENDING → COMPLETED`, which freezes the bill basis
and triggers invoice generation.

### 7.6 Money: invoice, payment, commission, settlement

**Invoice** — generated only by the server from approved quotation items + approved parts. Numbered from a DB
sequence inside the issuing transaction (no gaps/duplicates). Issued invoices are immutable; corrections are a
void + new invoice (or credit note), always audited. Customer/tractor/mechanic details are **snapshotted** onto the
invoice so later profile edits cannot rewrite history.

**Commission** — `commission_rules` (global / per category / per mechanic, effective-dated, `applies_to`
labour/parts/all). When a job completes, the applicable rule is **snapshotted** into an immutable `commissions`
row. Illustrative only (not a business rule):

| | Amount |
|---|---|
| Service amount (pre-tax) | ₹1,000.00 |
| Commission 15 % | ₹150.00 |
| Mechanic payable | ₹850.00 |

**Ledger** — an append-only `ledger_entries` table per mechanic is the basis for reconciliation (entries are never
edited; mistakes are reversed by new entries):

- *Online job:* platform receives ₹1,000 → ledger **payable to mechanic ₹850** (gateway fee, if any, handled per
  rule D3).
- *Cash job:* mechanic keeps the ₹1,000 cash → ledger **receivable from mechanic ₹150**.
- *Settlement run* nets both: e.g. 2 online jobs (₹1,700 payable) + 1 cash job (₹150 receivable) → **pay ₹1,550**.
  If the net is negative, the mechanic owes the platform and the admin dashboard shows the outstanding balance.

**Payments** — `PaymentProvider` interface with two implementations now:
- `CASH`: mechanic records the amount collected → `RECORDED`; confirmed by customer acknowledgement or admin.
- `SIMULATED`: shown only when `PAYMENTS_MODE=simulated`, with an unmissable "SIMULATION — no real money" banner and
  explicit *Simulate success / Simulate failure* buttons. Rows carry `is_simulated = true` and are tagged in every
  admin report. **No payment, paid-invoice or settlement rows are ever seeded or auto-created** (your rule 6, read
  strictly — see D8). Real gateways plug in behind the same interface later; no card data is ever stored.

Taxes are configuration (`tax_rates`), computed per line, shown as a breakup on the invoice. Who is the legal
"supplier" on the invoice (platform vs mechanic) has GST consequences — see Q6; the schema stores issuer details so
either model works.

### 7.7 Policies are configuration, not code
Cancellation windows/fees, reschedule limits, offer TTL, emergency cap, quote validity, commission defaults live in
`platform_settings` and are editable by Super Admin. **Seeded values are placeholders until the business confirms
them** and are labelled as such in the admin UI.

---

## 8. The 17-step journey, mapped to the backend

| # | Step | Actor | Module | Writes | Emits |
|---|---|---|---|---|---|
| 1 | Register, add tractor | Customer | auth, customers, tractors | users, customers, tractors, files | — |
| 2 | Pick service or custom request | Customer | services, bookings | bookings, booking_services, attachments | `booking.created` |
| 3 | Booking/request created | System | bookings, quotations | bookings, quotations(STANDARD) | — |
| 4 | Review special requirements | Admin | bookings, quotations | quotations(CUSTOM), status history | `quotation.sent` |
| 5 | Find eligible mechanics | System | bookings | booking_assignments(OFFERED) | `offer.new` |
| 6–7 | Mechanic receives and accepts | Mechanic | bookings | assignment → ACCEPTED, booking → ASSIGNED | — |
| 8 | Customer confirmation | System | notifications | notifications | `booking.updated` |
| 9 | Visit, arrive, start | Mechanic | job-records | job_records, status history | `booking.updated` |
| 10 | Record services and parts | Mechanic | job-records, spare-parts | job_activities, parts_usage, attachments | — |
| 11 | Additional work approval | Mechanic → Customer | quotations | quotations(ADDITIONAL_WORK) | `quotation.sent` |
| 12 | Complete service | Mechanic + Customer | job-records | job_records, booking → COMPLETED | `booking.completed` |
| 13 | Final invoice + commission snapshot | System | invoices, settlements | invoices, invoice_items, commissions (same transaction as completion) | `invoice.issued` |
| 14 | Pay (online-simulated / cash) | Customer / Mechanic | payments | payments | `payment.updated` |
| 15 | Payment → ledger | System | payments, settlements | ledger_entries (payable / receivable) | — |
| 16 | Tractor history updated | System | tractors | derived from completed jobs + invoices (no duplicate storage) | — |
| 17 | Admin reflects all | Admin | analytics | read-only aggregates | — |

Every write above also writes `audit_logs` (booking status, quotation revisions, part additions, customer approvals,
invoice changes, payments, settlement actions) **in the same transaction**.

---

## 9. Client architecture

### 9.1 Flutter (customer and mechanic apps)
- **Structure:** feature-first (`features/<name>/{data,domain,presentation}`), shared code in `packages/`.
- **State/DI:** Riverpod. **Navigation:** `go_router` with auth redirect guards.
- **Networking:** Dio with interceptors for token refresh, `Idempotency-Key`, and problem+json → typed errors.
- **Base URL:** `--dart-define=API_BASE_URL=http://10.0.2.2:3001` (emulator). Physical phone over USB: `adb reverse tcp:3001 tcp:3001` then `http://localhost:3001`. Android debug builds need a cleartext-HTTP network config (debug only).
- **Every screen has loading, empty and error states** (design-system widgets), large touch targets (≥ 48 dp, primary actions 56 dp), body text ≥ 16 sp.
- **Rural conditions:** compress images before upload, resumable/retriable uploads, cached last-known lists, no optimistic UI for money or status.
- **Localisation [DECISION D4]:** ARB-based from day one; English first, Hindi planned. Fonts with Devanagari coverage.
- **Navigation to customer (mechanic app):** hand off to the phone's maps app via a `geo:`/URL intent — **no map SDK, no API key, no billing** in v1 [DECISION D7].
- **Mechanic app background rule:** the ON/OFF switch only calls the API; the displayed state always comes back from the server.

### 9.2 Admin dashboard (Next.js)
- App Router, server components for tables/lists, TanStack Query for interactive data, Recharts for charts.
- **Auth:** the browser never holds the API tokens. Login goes through Next.js route handlers which keep the tokens in
  an **httpOnly, SameSite** cookie and proxy API calls (BFF). Navigation items are hidden by permission, but the
  **backend enforces** every permission regardless.
- Tables: server-side search, filters, sort and pagination; status badges from one shared component.
- Same-origin proxy means no CORS exposure to the browser; backend CORS allows only configured origins.

---

## 10. Design system (one brand across three interfaces)

**As built (Phase 2):** `packages/design_system/tokens.json` is the single source. `npm run tokens:build` generates
`tokens.css` (Tailwind 4 theme, admin dashboard) and `tractorcare_tokens.dart` (Flutter apps), so the three interfaces
cannot drift (the earlier "hand-synced" proposal was dropped). `npm run tokens:check` fails on stale output or any text
pair under WCAG AA (4.5:1). Full guide: [`DESIGN_SYSTEM.md`](DESIGN_SYSTEM.md).

| Token | Value | Origin |
|---|---|---|
| `primary` | `#2563EB` | **decided by the owner** |
| `onPrimary` / `surface` | `#FFFFFF` | **decided** |
| `background` | `#F8FAFC` | **decided** |
| hover/pressed/subtle shades, `text`, `textMuted`, borders, `success`/`warning`/`danger` | see `tokens.json` | derived, free to change |
| Type | `Inter` then `Noto Sans Devanagari` then the system stack (English + Hindi, D4); nothing bundled yet | temporary |
| Spacing / radius / touch target | 4-px scale / 6, 10, 16 px / 48 px minimum | derived |

Brand name **TractorMitra** (renamed from TractorCare on 2026-12-11) and the text-based logo are temporary. The name is read from the `brand.name` platform
setting, not typed into screens, so it can be replaced without code changes (rules in `DESIGN_SYSTEM.md`).
Status colours map from one enum (booking, payment, mechanic approval) so "Completed" looks the same everywhere, always
paired with text or an icon, never colour alone.

---

## 11. Security and privacy

- **RBAC:** four roles; admin permissions fine-grained (`admin_roles` → permission keys). Super Admin manages roles.
- **Data isolation:** customers see only their data; mechanics see only **assigned** jobs and only the customer details needed for the job (name, phone and location are released on acceptance).
- **Sensitive documents:** mechanic ID proofs are `SENSITIVE_ID` — readable only by the owner and admins with `mechanics.kyc.view`; downloads logged. We store ID **images** and, at most, a masked number (last 4 digits) rather than full ID numbers — full national-ID storage has legal restrictions; confirm with counsel.
- **Secrets:** only in `.env` (git-ignored); `.env.example` has placeholders; no credentials in docs or logs. Dev DB password is generated per machine, not `postgres`.
- **Network:** Postgres published on `127.0.0.1:5433` only; backend binds to localhost by default (the emulator's `10.0.2.2` reaches it).
- **Transport/headers:** `helmet`, strict CORS, request size limits, rate limits.
- **Audit:** append-only (DB trigger blocks `UPDATE`/`DELETE`) for the events listed in §8.
- **Personal data:** consent record at registration, soft-delete + retention policy, export/erase path. Plan a review against India's DPDP Act 2023 before real users; this is a legal task, not an engineering one.
- **Git:** repository is local only. No remote, no push, no publishing without your approval.

---

## 12. Testing strategy

| Level | Tool | What |
|---|---|---|
| Unit | Vitest (Nest 12's default; chosen over Jest in Phase 2) | Pricing, commission, rounding, state-machine table, eligibility — **table-driven, money paths first** |
| API e2e | Vitest + Supertest on the `tractor_platform_test` DB | Auth, **permission matrix**, bookings, quotations, parts approval, invoices, cash + simulated payments, settlement netting, DB consistency checks |
| Database guarantees | Vitest + `pg`, each test in a rolled-back transaction | Tries to **violate** every constraint and trigger (double-booking, duplicate winners, edits to issued invoices, simulated-payment mismatch, append-only tables) and expects PostgreSQL to refuse. Extended with every new guarantee |
| Journey | one scripted full-journey test (customer → mechanic → admin → payment → settlement) | runs the real services, not mocks |
| Flutter | widget tests for shared widgets and key flows | |
| Admin | component tests; Playwright smoke later | |

**Rule:** a module is not "done" until its tests pass and its docs are updated (your rule 16).
**Demo data** is produced by running the journey code, never by hand-inserting rows, and never creates payments (see §7.6).

---

## 13. Delivery plan

Your seven phases are kept. Three adjustments are proposed; **Phase 3–5 are split into sub-milestones** because each is
large, and **backend modules are built in the phase that needs them**, contract-first, each with e2e tests.

### Priority tiers (so we ship the money path first)

| Tier | Scope |
|---|---|
| **P0 — core journey** | auth, tractors, catalogue, standard booking, dispatch, job + parts + additional approval, invoice, cash + simulated payment, commission/settlement, audit |
| **P1** | custom requests and quote revisions, complaints, reviews, notifications/realtime, availability heuristics, reschedule |
| **P2** | inventory/suppliers/purchase records, coupons, advanced analytics, video uploads, maintenance reminders |

P2 tables are designed now but built last.

### Phases and exit criteria

| Phase | Deliverable | Exit criteria (all must be true) |
|---|---|---|
| **1 — Architecture** ✅ | ARCHITECTURE.md, DATABASE_DESIGN.md | You approve §15 decisions: **approved** |
| **2 — Foundation** ✅ *(built and verified 2026-12-07; migrations were consolidated, see D2)* | **Spikes first (≈1 day):** path-with-space builds for Nest, Next and Flutter; Prisma 7.10 pointed at `database/`; TS 7 vs 5/6 compatibility; OpenAPI→Dart approach; Docker memory footprint. **Then:** `git init` (local only), `.gitignore/.editorconfig`, workspaces, compose (Postgres 16 on 5433, healthcheck, named volume), NestJS app, full Prisma schema in domain-ordered migrations + raw-SQL constraints, reference seeds, `GET /health` + `/health/ready`, root README | `docker compose up` → healthy; migrate + seed clean on an empty DB; health endpoints green; lint/test scripts run; `.env.example` complete; port 5432 service untouched |
| **3 — Admin + backend core** *(3A backend ✅ built and verified 2026-12-08; 3A admin shell not started)* | **3A** auth, RBAC, shell/sidebar · **3B** catalogue, customers, mechanics (approval) · **3C** bookings, custom requests, quotations · **3D** invoices, payments, commission/settlement, overview + reports | per sub-milestone: API e2e green, UI wired to real API, no dead buttons |
| **4 — Customer app** | onboarding/OTP(dev), tractors, catalogue, booking, custom request, quotations, payments (simulated), invoices, history, support | runs on the emulator against the real backend; full flow works |
| **5 — Mechanic app** | onboarding/KYC, availability, offers, jobs, parts/labour, additional work, completion, earnings | same |
| **6 — Integration** | realtime events, cross-app journey test, polish | the 17-step journey passes end-to-end, three interfaces consistent |
| **7 — QA** | permission matrix, financial reconciliation tests, DB consistency checks, regression pass | all listed in your brief pass; defects triaged |

**Beyond scope of this plan (future):** real SMS OTP vendor, real payment gateway, push notifications, hosting/CI,
backups and monitoring, legal/tax review, app-store release.

At the end of every phase I will report: what was created, files changed, features done, commands to run, test
results, outstanding issues, and the next milestone.

---

## 14. Risks

| ID | Risk | Mitigation |
|---|---|---|
| R1 | **`D:\tractor app` contains a space.** Some Node/Gradle/CMake tooling and scripts mishandle spaces. | Phase 2 spike builds all three stacks first; all scripts quote paths. If a real blocker appears we revisit the path *before* writing code. |
| R2 | **RAM:** ≈4 GB free; Docker's VM limit is shared with another project's WSL config. | Only Postgres in Docker; backend/admin run on host. One emulator at a time — or use a **physical Android phone via USB** (lighter). Don't run Docker + emulator + many browser tabs together. |
| R3 | **Prisma `latest` = 8.0.0-rc** (release candidate) | Pin 7.10.1 explicitly; revisit when 8 is stable. |
| R4 | **TypeScript 7** is `latest`; ecosystem compatibility unverified | **Resolved in Phase 2:** pinned TypeScript 6.0.3 (TS 7 breaks `@nestjs/swagger`'s peer range). Revisit later. |
| R5 | Scope: three apps + backend + finance is multi-quarter work | Priority tiers (§13); P0 first; P2 last. |
| R6 | Business rules still undecided (commission base, gateway-fee bearer, cancellation fees, invoice issuer) | Everything configurable; open questions in §15; placeholders labelled. |
| R7 | Legal/tax: marketplace GST, contractor classification of mechanics, DPDP Act, ID-document handling | Out of engineering scope — needs a CA/lawyer before real users. Schema keeps the data needed to comply. |
| R8 | Stale `PATH` in terminals opened before install | Restart terminals/IDE (§2). |

---

## 15. Decision log and open questions

**D1–D9 were approved by the owner at the start of Phase 2** (the "Default" column is what is being built). The
"Implementation note" lines below record where Phase 2 refined a decision.

| ID | Decision | Default (recommended) | Alternative |
|---|---|---|---|
| D1 | Phase order | Keep your order (admin → customer → mechanic); backend modules built per phase; full-journey e2e test drives realistic data | "Thin vertical slice" first: one ugly end-to-end journey across all three, then widen |
| D2 | Schema timing & location | **Full schema in Phase 2** as ordered migrations (squashable before first production deploy); lives in `database/` | Migrate only what each phase needs |
| D3 | Commission base & gateway fees | Rule-driven. Seed default: **15 % on service + labour, 0 % on parts**; platform bears gateway fees | Commission on all lines; mechanic bears fees |
| D4 | Languages | English + Hindi (ARB from day one); other languages by request | English only |
| D5 | Additional work | Straight to customer for approval, **admin can see it**; emergency exception with cap + review queue | Admin pre-approves every additional quote |
| D6 | Stack pins | Prisma **7.10.1** (exact; npm `latest` is the 8.0 release candidate, never use it); TypeScript **6.0.3** (decided in the spike, see §3) | Wait for Prisma 8 stable |
| D7 | Maps in v1 | GPS capture + external navigation intent; **no map SDK/API key** | In-app map (Google Maps / OSM tiles; needs key or tile-usage policy) |
| D8 | "No fake successful payments" | Read strictly: simulated payments exist **only** when someone presses *Simulate*, are flagged `is_simulated`, and are never seeded | Allow demo-seeded simulated payments (clearly labelled) for prettier dashboards |
| D9 | Customer acknowledgement | Completion **code** the customer reads out | Tap-to-confirm in app |

**Implementation note on D2 (migrations):** the plan said "ordered, domain-by-domain migrations". Because the schema
was designed whole and no database held real data, Phase 2 instead produced **three** migrations, applied in
order: `extensions` (btree_gist, pg_trgm), `baseline_schema` (all 59 tables, generated by Prisma from the schema files),
and `constraints_and_triggers` (hand-written: everything Prisma cannot express). History after this point is normal,
one migration per change. Two lessons shaped this: Prisma models GIN indexes but ignores partial indexes, CHECK
constraints, exclusion constraints and triggers, so the trigram indexes are declared in the schema (otherwise Prisma
reports them as drift) while the rest are hand-written; and `prisma migrate dev` silently writes a migration when it finds
drift, so drift is *checked* with the read-only `npm run db:diff`.

**Needs your / your accountant's input (does not block Phase 2):**
- **Q6 — Invoice issuer.** Does the invoice come from the platform (service sold by us, mechanic is a subcontractor) or from the mechanic (we invoice only our commission)? This changes GST handling. The schema supports both.
- **Q7 — Initial policies:** cancellation windows/fees, reschedule limits, offer TTL (default proposal: 2 min), emergency cap, quote validity.
- **Q8 — Brand:** *answered provisionally.* Working name **TractorCare**, primary blue `#2563EB`, white, background `#F8FAFC`, a temporary text-based logo. All replaceable (`DESIGN_SYSTEM.md`); final name and logo are still open.
- **Q9 — Pilot geography:** first state/district (affects languages, service areas, default tax setup).
