# TractorMitra — tractor service platform

> **TractorMitra is the working name** (renamed from TractorCare on 2026-12-11; package ids, database and container names keep `tractorcare`). It lives in one setting (`brand.name`) and one pair of logo files, so it
> can be replaced without code changes. See `docs/DESIGN_SYSTEM.md`.

A marketplace connecting tractor owners with verified mechanics. One backend serves three interfaces:

| Interface | Technology | Status |
|---|---|---|
| Customer app | Flutter | **first version built:** request wizard (servicing, repair, spare parts, lubricants, other), tractor by brand > model > variant with purchase year and photo, follow the booking, approve parts, code, pay. Debug APK built earlier and ran on the Android emulator; the full job is proven on its web build. No real phone yet |
| Mechanic app | Flutter | **first version built:** assignment notifications, job page with customer, tractor, specification and location, visit confirmation, job steps, cash, earnings, profile. Debug APK built and installed on the emulator earlier; its screens are driven on the web build, not yet by hand on Android |
| Admin dashboard | Next.js + Tailwind | **first version built:** bookings queue with manual mechanic assignment, mechanics, customers, catalogue, tractor catalogue and parts, invoices, payments, settlements, team, settings, audit |
| **Backend API** | NestJS + Prisma + PostgreSQL | **built and tested:** sign-in, roles, settings, catalogue, tractors and specifications, people, bookings with manual assignment (automatic dispatch kept behind a setting, off), jobs with **inspection, estimates the customer approves, and a 14-stage tracker**, invoices, payments, ledger and settlements (161 unit and 429 end-to-end tests) |

> Mechanics are assigned **manually** by an admin for now (`dispatch.mode`). Most seeded tractor specifications are
> **unverified** (5 of 60 variants are verified against the maker's own page, with the link stored): see
> `docs/TRACTOR_SOURCES.md` and `docs/PLACEHOLDERS.md` before showing them to anyone.

## Status

| Phase | Scope | State |
|---|---|---|
| 1 | Architecture and database design (`docs/`) | **approved** |
| 2 | Git, structure, Docker PostgreSQL, NestJS backend, Prisma migrations, health endpoint | **built and verified** (see the Phase 2 report) |
| 3 | Backend modules and admin dashboard | **built, first version** (custom/quotation services, emergency bookings, document upload, refunds, reviews not built) |
| 4 | Customer app | **built, first version**; web build verified end to end. An Android debug build and emulator run were done on the earlier version; the request wizard and tractor pickers are not yet rebuilt for Android |
| 5 | Mechanic app | **built, first version**; same (the assignment and specification screens are not yet rebuilt for Android) |
| 6 | Integration | one full job proven across both apps and the API (`scripts/e2e/journey.mjs`) |
| 7 | QA and hardening | planned: real devices, accessibility review, load, security review, dependency audit |

## Start here

- **Run it:** `docs/DEVELOPER_SETUP.md`; **the three interfaces together:** `docs/APPS_AND_INTEGRATION.md`
- **How it is designed:** `docs/ARCHITECTURE.md`, `docs/DATABASE_DESIGN.md`
- **What is still a stand-in:** `docs/PLACEHOLDERS.md`: every provisional value and open business question
- **Sign-in, roles and security rules:** `docs/AUTH_AND_ACCESS.md`
- **Who is told what, and the notification centre:** `docs/NOTIFICATIONS.md`
- **Tractor Intelligence (oil, coolant, filters and service intervals for every tractor, from the supplied spreadsheets):** `docs/TRACTOR_INTELLIGENCE.md`
- **Look and feel:** `docs/DESIGN_SYSTEM.md`

```powershell
npm install; npm run setup:env; npm run db:up; npm run db:deploy; npm run db:seed; npm run dev:backend
npm run verify     # the full quality gate
```

## Principles

- **Business rules are configuration, not code.** Prices, commissions, cancellation rules and service charges are
  edited by an admin. Where a stand-in value exists it is flagged `is_provisional` and listed in `docs/PLACEHOLDERS.md`.
- **No fake money.** Payments in development are simulated only when someone presses "Simulate", are flagged
  `is_simulated` (the database refuses a mismatch), and are never seeded.
- **Records are kept.** Bookings, job records, parts used, invoices, payments, refunds, settlements and reviews can
  never be deleted. Audit, status-history, commission and invoice-line rows can never be edited either; an invoice can
  only be voided, and a ledger entry can only gain its settlement stamp. The database enforces this itself, so a bug in
  the application cannot break it.
- **Secrets stay out of git.** `.env` is ignored; `.env.example` documents every variable.

## Repository layout

```
apps/            customer_app/  mechanic_app/  (Flutter)   admin_dashboard/  (Next.js)
backend/         NestJS API
database/        schema/ (Prisma)  migrations/  seeds/
packages/        api_contracts/ (OpenAPI)  design_system/ (tokens)  tractor_core/ (shared Flutter code)  shared_models/
infrastructure/  docker/ (PostgreSQL)  deployment/
docs/  scripts/  tests/  storage/ (git-ignored uploads and backups)
```

Nothing in this repository has been published to GitHub or any other external service.
