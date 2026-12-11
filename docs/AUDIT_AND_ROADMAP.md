# Audit and roadmap: from first version to pilot-ready

Written 2026-12-09 against the "Complete Tractor Service & Repair Platform" brief (Phases 1 to 8). It is the Phase 1
deliverable (audit and issue list) and the plan for the rest. Update the status column as work lands; do not let it drift.

## 1. How the audit was done

| What | How | Result |
|---|---|---|
| Backend gate | `npm run verify` (schema naming, drift, typecheck, lint, build, unit, e2e) | green: 234 unit, 494 e2e |
| Dashboard | `npm run verify:admin`; `scripts/e2e/system-check.mjs`; `scripts/e2e/audit-dashboard.mjs` (every section, desktop and tablet widths, console errors, failed calls, screenshots in `storage/e2e/audit/`) | 12 sections load with real data; **0 console errors, 0 failed API calls, no horizontal scroll at 820 px**; **0 images on any page** |
| Flutter apps | `npm run verify:flutter` | analyze clean; 44 shared + 31 customer + 30 mechanic tests pass |
| All three together | `scripts/e2e/journey.mjs` | one job, request to paid invoice, with manual assignment: passed |
| Database use | every model searched for application code that reads or writes it (generated client excluded) | see issue I8 |
| Auth and registration | covered by the e2e suites and the system-check registration step | works (phone OTP with the fixed development code; admin password) |

Nothing found was *broken* in what exists. The issues below are things that are **missing or not yet what the brief asks for**.

## 2. Issues found

| # | Issue | Severity | Where |
|---|---|---|---|
| I1 | **No imagery anywhere.** Dashboard pages contain no `<img>`; the apps use icons. The brief asks for real tractor, engine, workshop and parts photographs | high (brief, visual) | all three |
| I2 | **Palette is the temporary blue** (`#2563EB`). The brief now asks for deep agricultural green, charcoal, off-white and a warm yellow/orange accent | medium | design tokens, all three |
| I3 | ~~A mechanic cannot reject an assigned job.~~ **FIXED 2026-12-09.** `POST /mechanic/jobs/:id/reject` (reason required, only before the mechanic sets off): the assignment becomes `REJECTED` with the reason, the booking returns to the admin queue as `SEARCHING`, and the mechanic loses the job. The reason is visible to admins only (booking page notice, "Who has had this job", and a "Declined this job earlier" warning in the assign dialog); the customer's timeline says only "The mechanic declined the job". Mechanic app: "I can't take this job". The dashboard no longer offers "Search again" in manual mode (`dispatchMode` on the admin booking detail). Tests: 5 e2e, 2 widget; live check `scripts/e2e/reject-flow.mjs` | done | `jobs.service.ts`, `offers.service.ts`, mechanic app, dashboard |
| I4 | **FIXED (M1).** ~~No inspection and estimate stage.~~ Today: a price is locked at booking, and the mechanic can only add extra *parts* for approval. The brief wants inspection, a mechanic-prepared estimate (labour + parts), customer approval before work, final invoice | high | state machine, jobs, both apps |
| I5 | **FIXED (M1).** ~~Customer tracker shows fewer stages than the brief's 14.~~ Not visible as stages: Under Admin Review, Mechanic Confirmed, Inspection Started, Estimate Shared, Payment Pending and Payment Completed | medium | customer app, derived view |
| I6 | **PHOTOS FIXED (M2); VIDEO NOT DONE.** ~~Uploads are images only (JPEG, PNG, WebP, 6 MB), and only for catalogue and tractor photos.~~ Customers now attach problem photos to a request and the assigned mechanic adds before, inspection, progress and after photos; videos are still not supported | high | `files` module |
| I7 | **FIXED (M3).** ~~Notifications: 3 event types, all to mechanics.~~ Every booking event now tells the right people (customer, mechanic, admins by permission); see `docs/NOTIFICATIONS.md` | done | `notification-events.ts`, `booking-notifier.service.ts` |
| I8 | **These tables have no application code at all:** `reviews`, `complaints` and `complaint_messages`, `refunds`, `coupons` and redemptions, `mechanic_documents`, `mechanic_payout_accounts`, `inventory` and movements, `suppliers`, `purchase_records`, `attachments`, `consents` | high | schema exists, no API, no UI |
| I9 | **Mechanic onboarding is thin.** Profile, skills, service area and availability exist. No profile photo, documents, bank details, experience, specialization or working hours | high | people module, mechanic app |
| I10 | **No support, complaints, disputes or refunds** in any interface | high | |
| I11 | **Payments are simulated only.** No gateway adapter, no webhook, no signature check. The simulated flow is clearly labelled and never shown as real | high (needs credentials) | money module |
| I12 | **No maps.** Location is GPS plus typed text; "Open in maps" hands off to the phone's map app. No picker, no live location sharing, no in-app chat | medium | apps |
| I13 | **PARTLY FIXED (M3).** Device-token table and `PUT /me/devices` exist; **nothing sends a push** (needs the owner's Firebase project). Apps poll every 10 to 15 s while open | medium (needs credentials) | |
| I14 | **No saved addresses, no promotional banners or offers, no onboarding screens, no skeleton loaders, essentially no animation** | medium | customer app |
| I15 | **Spare parts and lubricants have no customer-facing catalogue.** Parts exist for admins (fitments), none are seeded, no photos; "Buy spare parts" is a free-text request | medium | |
| I16 | **Tractor specifications are mostly unverified (5 of 60 variants verified, each with its manufacturer link; see `docs/TRACTOR_SOURCES.md`).** The dashboard says so and mechanics see "not verified". The brief says never invent specifications | high (honesty) | `tractors-india.json` |
| I17 | **Two stray demo bookings** (BK-2026-000024 in progress, -000025 awaiting approval) from failed test runs; the server correctly refuses to cancel them once work started | low | dev database |
| I18 | **Android APKs are older than the current screens** (built 2026-12-08 16:30) | medium | |

## 3. Requirement matrix

Status: **Built** works and is tested; **Partial** exists but differs from the brief; **Missing** nothing yet.

### Customer app (brief phase 2)

| Requirement | Status | Note |
|---|---|---|
| Home: welcome, five need-tiles, active bookings | Partial | search bar, service history, nearby availability, offers and banners, support entry missing (I14) |
| Tractor selection brand > model > variant, purchase year, photo | Built | horsepower comes from the variant specification; manufacturing year is not captured separately from purchase year |
| Tractor photo upload | Built | one photo per tractor |
| Catalogue with images and specs | Partial | specs unverified (I16); no model images (I1) |
| Service categories | Partial | 13 categories seeded; the brief's list of 11 needs mapping, plus descriptions, images, duration and required components to check |
| Problem text, **photos and videos**, preferred date and time | Partial | text, photos, date and slot work; video missing (I6) |
| Booking confirmation, unique ID, pending status, cancel | Built | cancellation fee numbers are unset by design (PLACEHOLDERS C) |
| Assigned mechanic details | Built | |
| 14-stage tracker | Built | computed by the server (`booking-tracker.ts`), identical for customer, mechanic and admin; animated in the apps |
| Account: profile, multiple tractors | Built | |
| Account: notifications screen | Built (M3) | bell with unread count, list, mark read |
| Account: saved addresses, invoices list, payment history, support, reviews and ratings | Missing | I8, I10, I14 |

### Mechanic app (phase 3)

| Requirement | Status | Note |
|---|---|---|
| Registration and admin approval before work | Partial | approval gate works; documents, photo, bank, experience, hours missing (I9) |
| Dashboard: assigned, today, pending, completed, earnings, availability, notifications | Partial | jobs list and earnings exist; "today's jobs" view and counts to check |
| Assigned job details incl. customer, location, tractor photo, specification | Built | the customer's problem photos are shown on the job page (M2) |
| Accept or reject with reason | Built | I3 (accept = "I have spoken to the customer"; reject needs a reason; only before setting off) |
| Contact customer, arrival status | Built | call, on my way, arrived |
| Inspection, faulty components, estimate, approval, before/after photos, labour and parts, final invoice | Partial | inspection, findings, estimate (labour, parts, other), approval, declined-then-revised, extra work, progress notes and the invoice are built and proven end to end; before/after photos wait for M2 (I6) |
| Earnings: job-wise, commission, pending, completed | Built | |

### Admin dashboard (phase 4)

| Requirement | Status | Note |
|---|---|---|
| Overview stats and charts | Partial | most counts exist; tractors registered, verified mechanics, category and revenue trend charts to add |
| Customer management | Built | uploaded photographs shown: no |
| Mechanic management: approve, reject, suspend | Built | document verification, performance and ratings: Missing (I8, I9) |
| Booking management: queue, details, manual assign, reassign, cancel | Built | review of estimates and complaints: Missing; no automatic assignment, as required |
| Tractor database management | Built | per-year records and hardware detail beyond the specs: to check against the fields |
| Service and parts management | Partial | services yes; parts without stock, photos or customer catalogue; lubricants (I15) |
| Finance: payments, payouts, commission, invoices, ledger | Built | refunds Missing (I8); gateway (I11) |
| Support and complaints | Missing | I10 |

### Real-world functionality (phase 5)

| Requirement | Status |
|---|---|
| In-app notifications for ten events | Built (M3, all three interfaces); push Missing (I13) |
| Maps, distance, directions, location sharing | Partial: distance and hand-off to the phone's maps only (I12) |
| Calling | Built; in-app chat Missing (the brief says "if supported") |
| Role-based auth, validation, authorization, secure uploads, error handling | Built (see `docs/AUTH_AND_ACCESS.md`); secure upload covers images only |

### Design (phase 6)

I1, I2, I14. Responsive: the dashboard is fine at 820 px; the apps are checked at one phone width only.

## 4. Things I cannot do without the owner

| Need | Why | What I will do meanwhile |
|---|---|---|
| **Photographs of real tractors, engines, workshops, parts** | Maker and stock photos are copyrighted. I will not scrape them. Openly licensed images exist (Wikimedia Commons) but each needs its licence and author checked and shown | Build every image slot, upload flow and attribution field now; use only images whose licence I have read and recorded |
| **Payment gateway test credentials** (for example Razorpay test keys) | A test-mode integration needs an account | Build the provider adapter and webhook signature check with unit tests; a payment stays "pending" until the provider confirms |
| **Push notification credentials** (Firebase project) | same | device-token table and sending interface; in-app notifications now |
| **Map provider and key** (Google Maps, Mapbox, or OpenStreetMap) | OpenStreetMap needs no key but its public tile servers are not meant for production traffic | use OpenStreetMap in development |
| **Verified tractor specifications** | I can research the makers' own published pages and mark a variant "verified" only with a source link recorded; I cannot certify figures from memory | a source-link field per variant and a research pass, brand by brand |
| **Business numbers:** cancellation fees, commission, tax, service prices | never invented (PLACEHOLDERS C) | stay configurable and unset |

## 5. Plan, in dependency order

Each milestone ends with: `npm run verify:all` green, the journey (or its successor) passing, and a short report.

| # | Milestone | Closes |
|---|---|---|
| M1 | **Workflow backbone. DONE** (see `docs/APPS_AND_INTEGRATION.md` "Inspection, estimates and the tracker"). Mechanic rejects an assigned job with a reason; inspection stage; estimate with labour and parts lines built on the existing quotation tables; customer approves or rejects; additional estimates; final invoice. Derived 14-stage tracker | I3, I4, I5 |
| M2 | **Media. PHOTOS DONE** (see `docs/APPS_AND_INTEGRATION.md` "Pictures on a booking"): problem photos on requests, before/inspection/progress/after photos, magic-byte checks, 6 MB limit, per-booking authorization, shown in all three interfaces. **Video is deferred** (needs its own size limit, content checks and streaming) | I6 |
| M3 | **Notifications. DONE** (see `docs/NOTIFICATIONS.md`). All events to the right role, a notification centre in each app and the dashboard, device-token table. Push sending waits for a Firebase project | I7, I13 (prep) |
| TI | **Tractor Intelligence. DONE** (see `docs/TRACTOR_INTELLIGENCE.md`). Three supplied workbooks imported into normalised tables (repeatable, dry-run, verified data never overwritten, every row traceable to file, worksheet and row); customer picks brand > series > model > 2WD/4WD and gets an automatic profile; the mechanic of an assigned job gets the Tractor Intelligence section, a spare-parts finder and compatible parts in estimates; oil, filter and service reminders by hours and months; admin management with verification, unmatched-model linking and import history. All imported figures are **unverified** until a person checks them. Not done: model pictures (none of the 212 models has one), general-inspection interval (in no sheet, left unset), pictures are part of M8 | brief "Build and Integrate Tractor Intelligence" |
| M4 | **People and trust.** Mechanic onboarding (photo, documents, bank, experience, hours) and admin verification; reviews and ratings; complaints, support tickets and refunds in all three interfaces | I8, I9, I10 |
| M5 | **Catalogue and shop.** Parts and lubricants with photos, prices, stock and fitments; customer browse; saved addresses; offers and banners | I14, I15 |
| M6 | **Payments.** Gateway adapter (test mode), webhook verification, refunds through the gateway | I11 |
| M7 | **Location.** Map picker, mechanic live location with consent, directions; chat if time allows | I12 |
| M8 | **Visual redesign.** Green palette in the tokens, imagery, onboarding, skeletons, transitions, animated tracker, chart animation, responsive checks, Android rebuild | I1, I2, I14, I18 |
| M9 | **Specification verification** (runs alongside): research per brand, recording the source. **STARTED 2026-12-09:** source-link field + database rule + verified-dataset import + dashboard/app display built and tested; 5 variants verified (Mahindra, Swaraj x2, Sonalika, Eicher); John Deere, New Holland, Kubota pages not machine-readable; 55 variants remain | I16 |
| M10 | **Phase 7 and 8.** Ten real end-to-end bookings through the three interfaces, including the exceptional cases, then the final quality check and the development report | all |

Order rationale: M1 to M4 change the data model and the shape of every screen, so the redesign (M8) comes after them or it
would be done twice. M6 and M7 depend on outside accounts and come late. M9 is research and can run at any time.

## 6. Rules these milestones keep

- Mechanic assignment stays admin-controlled. `dispatch.mode` stays `manual`; no automatic allocation is introduced.
- No invented business numbers, no invented specifications, no fake payments. Test accounts and data are labelled "(demo)" or "(test)".
- No real SMS, notification or payment is sent while testing.
- Nothing is committed or published without the owner's approval.
