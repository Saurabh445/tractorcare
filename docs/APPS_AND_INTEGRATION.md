# The three interfaces and how they fit together

One backend (`backend/`, NestJS) serves three clients. This page says what each one is, how to run it, how they were
tested together, and what is deliberately not there yet.

| Client | Technology | Folder | Dev address |
|---|---|---|---|
| Admin dashboard | Next.js 16 (App Router) + Tailwind 4 + TanStack Query + Recharts | `apps/admin_dashboard` | http://127.0.0.1:3000 |
| Customer app | Flutter 3.50 (Android first; also builds for web) | `apps/customer_app` | web build: http://localhost:5001 |
| Mechanic app | Flutter 3.50 | `apps/mechanic_app` | web build: http://localhost:5002 |
| Shared Flutter code | `package:tractor_core` (API client, sign-in, models, theme, widgets) | `packages/tractor_core` | n/a |
| Backend API | NestJS + Prisma + PostgreSQL | `backend` | http://127.0.0.1:3001 (docs at `/api/docs`) |

The apps' web builds exist only so the apps can be looked at on a PC; the product targets are Android (and later iOS).

## Run everything

```powershell
npm run db:up                          # PostgreSQL in Docker (port 5433)
npm run db:deploy                      # migrations
npm run db:seed                        # roles, permissions, settings, Super Admin from .env
npm run build; node backend/dist/main.js         # API on :3001   (or: npm run dev:backend)
npm run db:seed:demo                   # OPTIONAL: invented demo world, labelled "(demo)" (development database only)

npm run build -w apps/admin_dashboard; npm run start:admin       # dashboard on :3000

# Flutter apps in a browser (flutter must be on PATH, e.g. D:\dev\flutter\bin)
cd apps/customer_app; flutter build web --release; cd ../..; npm run serve:customer    # :5001
cd apps/mechanic_app; flutter build web --release; cd ../..; npm run serve:mechanic    # :5002
```

The two web ports are fixed because the backend only allows those origins (`CORS_ALLOWED_ORIGINS` in `.env`).

On an Android emulator the apps reach the PC at `http://10.0.2.2:3001` automatically. For a real phone on the same Wi-Fi
use `flutter run --dart-define=API_BASE_URL=http://<PC-address>:3001` (and add that origin to the backend's CORS list only
if you test the web build from another machine).

### Sign-in for the demo

| Who | How |
|---|---|
| Admin | email in `.env` (`SUPER_ADMIN_EMAIL`) + password in `.env`. Never printed anywhere |
| Customers (demo) | phones `+919000000001`, `…002`, `…003`; code `123456` |
| Mechanics (demo) | phones `+919000000101`, `…102`, `…103` (approved), `…104` (waiting for approval); code `123456` |

The fixed code exists only with `AUTH_MODE=dev`, and the apps show a visible "Development mode" notice. The server asks
for at most 5 codes per phone per hour, with a 30 second pause between codes: this is a real protection and stays on, which
is why the browser test harness keeps its login between runs.

## Look and feel (TractorCare design reference, 2026-12-10)

The owner's `TractorCare.pdf` is the visual reference for all three interfaces. What follows it:

- **Palette**: the PDF's hex values in `packages/design_system/tokens.json` (primary #236B45, dark forest #174B32,
  secondary green #72A77A as the `leaf` token, light green #EAF3E9, warm yellow #F4B942, background #F7F8F4, text #202820).
  The PDF's secondary text colour #727C73 is only 4.0:1 on the background, so the token is darkened to #646E65 (4.97:1);
  `npm run tokens:check` keeps all 24 text pairs at WCAG AA.
- **Type**: Inter (body, labels, data) and Poppins (headings, buttons), bundled under the SIL Open Font Licence: never
  fetched at run time. Flutter: `packages/tractor_core/assets/fonts`; dashboard: `apps/admin_dashboard/app/fonts`.
- **Photographs**: 12 openly licensed photos from Wikimedia Commons (CC0 / public domain / CC BY / CC BY-SA), one per use,
  fetched and cropped to 16:10 by `node scripts/images/fetch-images.mjs`, which refuses any other licence and records the
  author, licence and source in `packages/design_system/images/credits.json`. Credits are shown in every interface:
  Profile > Image credits in both apps, and `/credits` on the dashboard (public, linked from the sign-in page). The PDF's
  own artwork is concept art and is not used. Tractor cards show the customer's own photo of their tractor, never a
  stock picture of a different model.
- **Customer app**: photo sign-in, home with greeting, photo banner, a photo card per request kind, your tractors and
  active bookings; bottom bar Home, My tractors, **Book** (raised button that opens the booking form), Bookings, Profile; a
  "Request sent" confirmation with an animated tick on the booking page opened straight after sending.
- **Mechanic app**: photo sign-in; Home with name, duty status, real counts (assigned, in progress, completed) and balance;
  bottom bar Home, My jobs (Open / History tabs), Tractors ("Tractor details": parts finder and the tractor profile of each
  open job), Earnings, Profile. `/history` still opens past jobs on their own page.
- **Dashboard**: split sign-in page with a workshop photo; forest-green sidebar with icons and a clear active state; Overview
  with a welcome banner and working quick-action links, icon KPI cards, an animated bar chart and a bookings-by-status donut
  (coloured by meaning). Every figure comes from `GET admin/overview`; nothing from the PDF's sample numbers is shown.
- **Motion**: short fade/slide page transitions, press feedback on cards and buttons, card entrance fades, skeleton
  loaders instead of bare spinners, the tracker replays its progress when a real stage changes. All animations are
  finite and switch off when the system asks for reduced motion.
- **Inspection**: `node scripts/e2e/ui-tour.mjs [customer|mechanic|dashboard]` opens every major screen signed in and saves
  screenshots to `storage/e2e/shots/tour-*.png` (read-only).

### Refinement (2026-12-10, later): product look, not template look

A second pass removed what made the screens look generated:
- **No gradients or tints over photographs** anywhere. Photos sit untouched in plain frames: beside the form on the
  sign-in screens, beside the text in the customer's offer card, in the service tiles.
- **One type family**: Inter for headings too (Poppins is still bundled but unused). Charcoal headings (#1D2320),
  smaller sizes, neutral grey background (#F3F4F2) instead of a warm tint, 8 px corners instead of 16-24 px.
- **Flat chrome**: white app bars and bottom bars with a hairline instead of shadows; the customer's Book tab is a plain
  tab (no raised pill); the dashboard sidebar is white with a light-green active item; cards have no hover lift.
- **Restrained colour**: green for actions and status; yellow only for warnings. Notification cards are white with a
  coloured icon tile; the dashboard's KPI cards have no coloured chips; the bar chart is solid green.
- **Distinct roles**: the customer home leads with one offer and the services; the mechanic home starts with one
  work-summary panel (assigned / in progress / completed, then the balance); the dashboard opens on a plain
  "Overview" header with its main actions, KPIs, charts and the recent-bookings table.
- **Motion**: 150-200 ms fades only. No staggered cascades, no bounce, no card lifting; loading placeholders pulse
  flat grey.

## Android (what was actually tried)

`flutter build apk --debug` works for both apps (about 3 minutes cold, then faster). The customer app was installed on the
emulator `tractor_pixel_api36`, signed in with a demo phone and showed live bookings from the backend over
`http://10.0.2.2:3001`. The mechanic app was built and installed on the same emulator but its screens were exercised on the
web build only. Nothing has run on a physical phone, and no release build, signing key or store listing exists.

**Not repeated since the manual-assignment work.** Both debug APKs date from 2026-12-08 16:30, before the request wizard,
the tractor catalogue pickers (variant, purchase year, photo) and the mechanic's assignment and specification screens were
written. Those screens are verified by Flutter widget tests and by the web-build journey; they have not been built for or
run on Android. Rebuild (`flutter build apk --debug` in each app) and look at them on the emulator before relying on them
there. The photo picker and the "use my location" button are the parts most likely to behave differently on a phone.

Things the Android build needed on this machine (each cost a failed build to find):

- NDK 28.2.13676358 in `D:\Android\Sdk\ndk`. Gradle tries to download it itself and fails; `sdkmanager.bat` mangles the
  `ndk;28...` argument when called from Git Bash, so run it from a `.cmd` file.
- `GRADLE_USER_HOME` on `D:` (for example `D:/dev/gradle-home`), `ANDROID_HOME=D:/Android/Sdk`.
- `kotlin.incremental=false` in each app's `android/gradle.properties`. The pub cache is on `C:` and the project on `D:`;
  Kotlin's incremental compiler cannot span two drive roots ("Could not close incremental caches").
- Debug builds allow plain-http to the dev backend (`android/app/src/debug/AndroidManifest.xml`); release builds do not.
- The launcher icon is still Flutter's default and the app names are "TractorMitra" and "TractorMitra Mechanic" (renamed from TractorCare on 2026-12-11; package ids stay app.tractorcare.*).

## How the dashboard talks to the API

The browser never holds a token. The dashboard is a small proxy ("backend for frontend"):

- `POST /api/auth/login` signs in with the API and stores the access and refresh tokens in **httpOnly, SameSite=Lax
  cookies** (`tc_at`, `tc_rt`; `Secure` in production).
- `/api/bff/*` forwards each call to the backend with the bearer token. On a 401 it refreshes once (one refresh shared by
  all calls that fail together, because refresh tokens rotate and reuse is treated as theft) and retries.
- State-changing calls must carry a same-origin `Origin` header, which blocks cross-site form posts.
- The menu hides sections the signed-in admin lacks permission for; the server still checks every request.
- `proxy.ts` (Next 16's replacement for middleware) sends signed-out visitors to `/login`.

## How the apps talk to the API

- Phone number + one-time code (`POST /auth/otp/request`, `/auth/otp/verify` with `app: customer | mechanic`). A new number
  gets a short registration step (name + terms). A mechanic account cannot sign in to the customer app and vice versa.
- Tokens live in the platform keystore (`flutter_secure_storage`). A single refresh is shared by simultaneous 401s.
- Every screen has loading, empty and error states with a "Try again" button; failed requests are not silently retried.
- Notification centre in all three interfaces (bell, unread count, list, mark read): `docs/NOTIFICATIONS.md`. No push notifications yet: screens poll every 10 to 15 seconds while open.
- Text is at least 16 sp, touch targets at least 48 dp. English only for now.

## What each client does today

**Admin dashboard:** overview with charts, a bookings queue (requests nobody has been assigned to are flagged), booking
detail with the customer, the tractor card (photo, specification, fitting parts) and an **Assign mechanic** dialog, cancel
(before work starts), mechanics (approve, reject, suspend, details), customers, catalogue (services, prices, tax rates,
categories, time slots), **tractor catalogue** (brand > model > variant, specification sheet per variant, spare parts and
which tractors they fit, bulk import), invoices, payments (confirm cash, simulate), settlements (draft, approve, mark
paid), team and roles, settings (including `dispatch.mode`), audit log.

**Customer app:** sign in; the first screen asks **what do you need** (servicing, repair, buy spare parts, engine oil and
lubricants, something else). Add and edit tractors by choosing **brand > model > variant** from the catalogue (or typing
your own when it is not listed), the **year of purchase** (the app shows the tractor's age) and a photo. Servicing and
repair pick from the priced service list (price shown and locked before booking); the other kinds are described in words and
sent as direct requests with no quotation. Every request takes a time slot, a location (GPS or typed address) and notes.
Then: follow the booking (a **14-stage tracker**, animated, plus a one-line summary at the top), see which mechanic was
assigned and that they confirmed the visit, **read what the mechanic found, approve or decline the mechanic's estimate** (and
any extra work or extra part), read the mechanic's progress updates, read the 6-digit completion code to the mechanic, see the bill, pay online (simulated in development) or pay cash,
cancel before work starts, call the mechanic.

**Mechanic app:** sign in, profile (skills, service area, "use my location"), duty on/off. A job the admin assigns arrives
as a **notification** ("New job assigned", an unread badge, and a job card). The job page shows the customer (with a call
button), what they asked for, when, the location (open in maps), the tractor's photo and **specification**, and the spare
parts that fit. The mechanic **confirms the visit with the customer** (with a note) before the first step, or taps **"I can't take this
job"** and gives a reason (only until they set off): the booking returns to the admin queue, the admin reads the reason
and picks someone else, and the customer sees only that a mechanic is still being found. Then the job
steps (on my way, arrived, **start inspection**, **record what I found** with the faulty parts, **send an estimate**, start work
only when a price is agreed, post a progress update, send an extra-work estimate, ask for an extra part, work finished, enter the customer's code), record cash received,
past jobs, earnings and settlements. The job-offer screen with a countdown (accept or pass) still exists for the automatic
mode, which is off (see below).

**Assignment is manual.** The setting `dispatch.mode` is `manual` by default, and a missing or unknown value counts as
manual. Nothing is offered to mechanics on its own: a new request waits in the admin queue until an admin picks a mechanic
(the dialog lists approved mechanics with distance and shows why one cannot be chosen, for example a clashing job in the
same time window). Automatic dispatch (offers to nearby mechanics, first to accept wins) is still in the backend so the
product can switch to it later by changing that one setting; it is not used and not part of the proven journey.

## Inspection, estimates and the tracker

The path of a job between "the mechanic reached the tractor" and "work is finished":

```
ARRIVED --start inspection--> INSPECTING --send estimate--> AWAITING_APPROVAL --customer approves--> IN_PROGRESS
                                  ^                               |  customer declines
                                  +-------------------------------+  (back to INSPECTING; the mechanic revises)
ARRIVED / INSPECTING --start work--> IN_PROGRESS     (only for a booking that already has an agreed price)
IN_PROGRESS --extra-work estimate--> AWAITING_APPROVAL --approve or decline--> IN_PROGRESS
```

* **An estimate is a quotation.** It is stored in the existing quotation tables, so the database guarantees what it
  guaranteed already: once sent, its lines cannot be edited; the customer's answer records who, when and from which
  device; a declined estimate is never edited, the mechanic sends the next *revision* (the old one becomes `SUPERSEDED`);
  what the customer approved is exactly what is invoiced. Kind `CUSTOM` is the price of a job that had none (a repair
  priced after inspection); kind `ADDITIONAL_WORK` is extra, on top of an agreed price.
* **A job with no agreed price cannot start.** `POST /mechanic/jobs/:id/start` answers `409 ESTIMATE_REQUIRED` until the
  customer has approved a price: approving the first estimate starts the work by itself. A priced service may be started
  straight away, or inspected first.
* **Lines and tax.** Labour, part and other lines, each with a quantity and a price; labour carries the tax rate in the
  setting `estimate.labour_tax_percent` (unset means 0%), parts and other lines carry none. The server prices it; the
  apps only preview the total (in whole paise, never in floating point).
* **Invoice** = the agreed price (the booking's own quotation, or the approved `CUSTOM` estimate) + every approved
  `ADDITIONAL_WORK` estimate + approved extra parts. A declined, replaced or expired estimate is never billed. Commission
  stays on service and labour lines only.
* **Cancelling.** A booking waiting on an answer can be cancelled by the customer or an admin only if no work has started
  (an unresponsive customer must not trap a mechanic); the waiting estimate is then marked `EXPIRED`. A pending
  extra-work estimate on a job under way cannot be used to cancel it.
* **The tracker** (`backend/src/modules/bookings/booking-tracker.ts`) is computed on the server from the booking's facts and
  returned as `tracker` on every booking detail the customer, mechanic and admin read, so the three interfaces cannot
  disagree. 14 stages: Request submitted, Under admin review, Mechanic assigned, Mechanic confirmed, Mechanic on the way,
  Mechanic reached, Inspection started, Estimate shared, Customer approval pending, Repair or service in progress, Work
  completed, Payment pending, Payment completed, Booking closed. Each is `done`, `current`, `upcoming` or `skipped` (a stage
  this job does not need, such as "Mechanic confirmed" when the mechanic never confirmed separately, or the estimate stages
  of a fixed-price service). The apps animate it (stages appear one after another, the current one pulses a few times then
  rests, and nothing moves when the device asks for reduced motion).

| Who | Endpoint |
| --- | --- |
| Mechanic | `POST /mechanic/jobs/:id/inspection/start`, `PUT /mechanic/jobs/:id/inspection` (summary and faulty parts), `POST /mechanic/jobs/:id/estimate`, `POST /mechanic/jobs/:id/progress` |
| Customer | `POST /bookings/:id/estimates/:quotationId/approve`, `POST /bookings/:id/estimates/:quotationId/reject` (optional reason) |
| All three | the booking detail carries `estimates`, `tracker` and `job.inspectionSummary / faultyComponents / progress` |

## Pictures on a booking

The customer sends pictures of the problem; the assigned mechanic adds pictures as the job goes on; the admin sees all
of them on the booking page. Every picture is a private file owned by the booking (the `attachments` table, with a
`purpose`), stored through the same checks as every other upload: the real bytes must be a JPEG, PNG or WebP (the file
name and declared type are never trusted) and at most 6 MB.

| Purpose | Who adds it | When (booking status) |
| --- | --- | --- |
| `REQUEST` | the booking's customer | until the booking is completed or cancelled |
| `BEFORE` | the assigned mechanic | arrived, inspecting, waiting for the customer, in progress |
| `INSPECTION` | the assigned mechanic | inspecting, waiting for the customer |
| `PROGRESS` | the assigned mechanic | in progress, waiting for the customer |
| `AFTER` | the assigned mechanic | in progress, work finished (awaiting the customer's code) |

* **The server decides what is open.** The mechanic's job detail lists `photoPurposes` (what may be added right now) and
  the customer's booking has `canAddPhotos`; the apps only show those buttons. A picture outside its window is
  `409 PHOTO_NOT_ALLOWED_NOW` with a plain-words message.
* **Endpoints.** Customer: `POST /bookings/:id/photos?caption=`. Mechanic: `POST /mechanic/jobs/:id/photos?purpose=&caption=`.
  The picture is the raw request body (`Content-Type: image/jpeg | image/png | image/webp`, optional `x-file-name`).
  Both return the updated booking, whose `photos` list carries `{ id, url, purpose, caption, by, at }`.
* **Limits** (technical guard rails, not business policy; `booking-photos.ts`): 6 pictures of the problem, 6 before, 6
  after, 10 inspection and 10 progress pictures per booking; captions are optional and at most 140 characters. Over the
  limit is `409 PHOTO_LIMIT_REACHED`. The booking row is locked while saving, so two uploads at once cannot both slip
  under it.
* **Who can open one** (`GET /files/:id`, 404 for everyone else): the booking's customer, the mechanic the booking is
  assigned to *now* (it is withdrawn if the job is reassigned and given to the new mechanic), the uploader, and admins.
  Pictures are never edited or deleted: they are evidence of the job.
* **In the apps.** The request form has an optional "Photos of the problem" section: the pictures are uploaded as soon as
  the request exists, and if one fails the request is kept and the customer is told they can add it from the booking page
  (the "image upload fails" case). The customer's booking page and the mechanic's job page share one `BookingPhotosCard`
  (grouped by purpose, tap to enlarge); the dashboard's booking page has a Photos card.
* **Not done yet:** video. The storage and `attachment_kind` enum allow it, but it needs its own size limit, content
  checks and streaming; it is listed in the roadmap.

## Tractor Intelligence (oil, coolant, filters, intervals, reminders)

One feature across the three interfaces, built from three supplied workbooks; the full description is
`docs/TRACTOR_INTELLIGENCE.md`. How it shows up where:

* **Customer app:** *My tractors > Add tractor* picks brand > series > model > 2WD / 4WD > version (nothing about the engine is
  typed). Each tractor has a profile (Overview, Engine & fluids, Parts & filters, Maintenance) and the customer can update the
  running hours (never down).
* **Mechanic app:** a job the admin has assigned shows a **Tractor Intelligence** card on its own. It opens the same four tabs,
  with a *Search all parts* finder and *Add to estimate* for compatible parts (only while inspecting or working). The mechanic
  updates the meter and records what was replaced.
* **Admin dashboard:** *Tractor Intelligence* (Overview, Models, Series, Filters & parts, Oil & coolant, Service intervals,
  Unmatched models, Imports): view, add and edit, import a new workbook (check-only first), verify, import history.
* **One source of truth:** the three views are built by the same backend code from the same tables, so the customer's profile,
  the mechanic's job card and the admin's preview of that tractor are the same data (`intelligence-check.mjs` compares them
  byte for byte).
* **Honesty rules the screens follow:** everything imported is "not verified" until an admin verifies it; quantities,
  intervals and prices are labelled indicative; a part tied by a similar or group name carries a "verify it fits" warning;
  unknown stays unknown ("Specifications not yet verified.", no inspection reminder until an interval is set).
* **Not done: model pictures.** None of the 212 models in the catalogue has a picture yet (checked in the database). The
  brief asks for real photographs; the standing rule is AI-generated or openly licensed images only, so none was scraped or
  invented. An admin can upload one per model (*Tractor Intelligence > Models*), and the apps show it as "Catalogue picture of
  the model, not your tractor"; until then there is no model picture to show. Imagery is part of M8.

## Integration testing

| Layer | Where | What it proves | Result when last run |
|---|---|---|---|
| Backend unit | `backend/src/**/*.spec.ts` | pure logic: money, pricing, commission, booking state rules, tokens, geo, tractor age and import | 234 tests pass (25 files) |
| Backend e2e | `backend/test/*.e2e-spec.ts` (18 files, uses `tractor_platform_test`) | every rule and permission; dispatch, **manual assignment and rejection**, tractor catalogue, **Tractor Intelligence (import, profile, finder, reminders, drive-type rule)**, completion code, money, ledger | 494 tests pass |
| Dashboard ↔ API | `scripts/e2e/system-check.mjs` (headless browser through the real proxy; needs the dashboard on :3000) | login, every menu section opens with real data, registration and a customer request reaching the admin | 35 of 35 checks pass |
| Customer + Mechanic + API | `scripts/e2e/journey.mjs` (see below) | one real job, with manual assignment, from request to payment across both apps and the API | passed (2026-12-09) |
| Repair with no price: inspect, estimate, decline, revise, approve, pay | `scripts/e2e/estimate-flow.mjs` (both real apps and the API; the customer asks for the repair in the app) | the whole estimate path, plus the server's tracker checked against the screens at each stage; the invoice is exactly the approved revision; **pictures through the real file chooser: the customer's problem photo in the request form, the mechanic's inspection and "after" photos, each checked on the server and seen on the customer's page** (the dashboard gallery was checked separately in a browser: images decode and are grouped by purpose) | passed (2026-12-09, BK-2026-000038) |
| Notification centre in all three interfaces | `scripts/e2e/notifications-check.mjs` (real dashboard, customer app and mechanic app, run after `estimate-flow.mjs`) | unread counts on the three bells, the lists, opening a booking from a message, the count going down, mark all read, read state surviving a reload; no message carries the completion code | passed (2026-12-09) |
| Mechanic rejects a job | `scripts/e2e/reject-flow.mjs` (real mechanic app on :5002, real API) | reason required; booking back in the admin queue; admin sees the reason, customer never does; declining mechanic flagged but not blocked | passed (2026-12-09) |
| Flutter unit/widget | `npm run verify:flutter` | analyze clean; error mapping, login flow, role separation, bill totals, the request wizard, tractor age, assignment notification, job page with specification, visit confirmation, turning a job down, **pictures: the shared card, the upload call, adding one from the booking page or the request form, a failed upload that keeps the request, and typed text surviving a scroll**, **the tracker, the estimate builder and the customer's approve or decline, findings, progress updates** | pass: 44 shared + 31 customer + 30 mechanic tests |
| Tractor Intelligence, live API and database | `scripts/e2e/intelligence-check.mjs` (then `--after-restart`) | the whole feature through the real API: re-import adds nothing, register a tractor, profile, booking, **manual** assignment, the mechanic's profile arriving by itself, finder, estimate from compatible parts, hours (never backwards), reminders, the same data in all three views, and the same data after the backend is restarted | 60 checks + 8 after restart pass (2026-12-09, BK-2026-000042) |
| Tractor Intelligence, dashboard | `scripts/e2e/intelligence-dashboard.mjs` (real dashboard on :3000) | every tab opens with real data and paging; each record shows its file, worksheet and row; check-only import; verify and unmatched-link flows | 32 checks pass (2026-12-09) |
| Tractor Intelligence, customer and mechanic apps | `scripts/e2e/intelligence-apps.mjs` (real apps on :5001 / :5002) | the customer's tractor profile and the mechanic's automatic section and finder, read through the accessibility tree: figures match the database, warnings present, no invented part | 23 checks pass (2026-12-09) |

`npm run verify` (backend gate), `npm run verify:admin` and `npm run verify:flutter` are the three commands that must be
green; `npm run verify:all` runs them in turn.

`scripts/e2e/journey.mjs` drives the two Flutter **web** builds in headless Chrome through the accessibility tree (what a
screen reader sees): the customer sends a servicing request for an engine oil change; the request waits in the admin queue
unassigned (proving nothing is dispatched automatically); the admin picks the mechanic, through the same API calls the
dashboard dialog makes; the mechanic is notified, reads the customer, the note, the location and the tractor specification,
and confirms the visit with the customer; the customer sees that confirmation; the mechanic travels, arrives, starts and asks
for an extra part; the customer approves it; the mechanic finishes and enters the customer's code; the customer pays; the
mechanic sees the earnings entry; finally the admin API is asked whether the invoice total equals the pinned price plus the
approved part. It needs `puppeteer-core`, Chrome (see the header of the script) and the demo data.

The journey writes one booking to the **development** database each run, and a finished job keeps that mechanic's time
window occupied, so run it once per (day, slot, mechanic): set `JOURNEY_SLOT` (Morning, Midday, Afternoon, Evening) to use
another slot. A run that stops half-way leaves a booking that **cannot be cancelled** once work has started (the server
refuses it, correctly) and that still holds the mechanic's slot, so choose another slot for the next attempt.

**Driver notes** (`scripts/e2e/flutter-driver.mjs`), learned the hard way:

* Flutter only builds what is near the screen, so text that is off screen is not in the accessibility tree at all. Use
  `scrollToText(text)`, which scrolls until the text is comfortably inside the viewport, before reading or tapping it.
* In this accessibility mode a **text box that scrolls far out of view comes back empty** in the browser. The app is not at
  fault: a plain Flutter widget test ("what the customer typed is still there after the form is scrolled far away and back")
  proves the text is kept. The scripts therefore fill the long request form in a viewport tall enough to show all of it.
* Pictures are chosen by tapping "Choose from gallery" while waiting for the browser's file chooser
  (`page.waitForFileChooser`), then handing it a real PNG that `estimate-flow.mjs` generates in code. A made-up file that is
  not a decodable image would still pass the server's byte check but could not be shown, so it would prove less.

## Things found by integration testing (and fixed)

- The apps' API base URL lacked a trailing slash, so every call went to `/api/v1auth/...`.
- A completed booking's total omitted approved extra parts on screen (the invoice was right).
- A "location saved" snackbar covered the "Place booking" button for four seconds.
- The code-entry buttons could overflow at large text sizes (now they wrap).
- Admin assign gave 500 when the offer had no timestamp; a job override returned 404 before checking its status; assigning
  an unassigned booking was an illegal state change. All covered by `backend/test/dispatch.e2e-spec.ts`.
- The manual-assignment journey first failed at "mechanic asks for an extra part". The test, not the app, was out of date:
  the job page grew a tractor card and a specification card, which pushed the list of proposed parts below the visible
  area, and Flutter only builds what is near the screen, so the test could no longer see it. The mechanic is still told at
  the top of the page ("The customer has to approve the extra part before you carry on"), and the journey now waits for that.
  Lesson: a driver that reads the accessibility tree can only see what is on screen; wait for text near the top.

## Known limits (also listed in `docs/PLACEHOLDERS.md`)

- Not built: custom or quotation-required services, emergency bookings, mechanic document upload and file storage, extra
  labour lines (parts only), commission-rule screens (a provisional 15% global rule is seeded), reviews, complaints,
  coupons, refunds, inventory, cancellation fees and rescheduling, push notifications, maps (location is by GPS and text).
- A completed job keeps its time window occupied for that mechanic (the dispatcher treats it as "accepted"), so a second
  booking in the same slot on the same day is never offered to that mechanic even after the first job finished early.
- Dispatch (and the admin's list of assignable mechanics) loads all approved mechanics into memory before filtering: fine
  for a pilot, not for thousands.
- **Most tractor specifications are unverified (5 of 60 variants are verified, each with its manufacturer link: see
  `docs/TRACTOR_SOURCES.md`).** The seeded catalogue (16 brands, 47 models, 59 variants) comes from
  `database/seeds/data/tractors-india.json`, whose own header says it was compiled from memory of makers' headline figures
  and **not checked against current brochures**. Verify before showing the figures to real customers or mechanics. Spare
  parts and which tractors they fit are only as complete as the admin makes them.
- The mechanic's confirmation with the customer is recorded as a time and an optional note on the booking; the platform
  does not call or message the customer for them, and cannot check that the conversation happened. There is still no push notification: both apps ask the server every few seconds while open.
- Admins cannot cancel a booking once work has started; the way out is the "complete override" or finishing the job.
- A booking has no idempotency key; a duplicate booking for the same tractor and slot is refused instead.
- Parts carry no tax and no commission (approved default D3).
- The invoice issuer's legal details are unset until the owner provides them.
- Application ids `app.tractorcare.*`, the `+91` default country code and the business time-zone offset (330 minutes) are
  placeholders.

## Engine-hour readings and usage analytics

Customers add hour-meter readings from Home ("Update Tractor Hours") and when adding a tractor. Mechanics record readings on jobs. Admins analyse the readings at `/usage`. Full design, rules and API: `docs/USAGE_ANALYTICS.md`.

## Design deck "Next" features (2026-12-14)

The UI/UX design deck (`TractorMitra_Complete_Platform_UI_UX_Design_Deck.pdf`) listed three "Next" features and one
"proposed polish". All four are built; migration `20261214100000_feedback_checklist_meter_photo` (additive).

| Feature | API | Customer app | Mechanic app | Dashboard |
|---|---|---|---|---|
| Owner rating after a job | `POST bookings/:id/review` (once, COMPLETED only; 1-5 stars, tags `ON_TIME`, `EXPLAINED_WORK`, `FAIR_PRICE`, `CLEAN_WORK`, `POLITE`, comment up to 500). `POST admin/bookings/:id/review/status` (`bookings.manage`) hides or shows it. Booking view: `review`, `canReview`, `mechanic.ratingCount`. | "How did it go?" card on a completed booking opens the feedback screen; the mechanic card shows "4.5 from 2 ratings". | "The customer's rating" card on the job (hidden ratings are not sent). | Booking page: stars, tags, comment, Hide / Show again. |
| Inspection checklist | `PUT mechanic/jobs/:id/inspection` takes `checklist: [{ item, result: OK \| FIX \| REPLACE, note? }]` (max 40). Saving without `checklist` keeps the saved one. Stored in `job_records.inspection_checklist`. | "What the mechanic found" lists it, items needing work first. | "Inspection checklist" button while inspecting: 12 standard items + own items, OK / Fix / New per item; "Save and build the estimate (N items)" opens the estimate builder with a PART line per New and a LABOUR line per Fix (prices left to the mechanic). | Booking page, Inspection card. |
| Meter photo with an hour reading | `POST customer/tractors/:id/hours/:readingId/photo` (raw JPEG/PNG/WebP, 6 MB, one per reading, only the person who gave the reading; 409 `METER_PHOTO_EXISTS`). Readings carry `photoUrl`. File is PRIVATE: the owner and admins can open it. | "Photo of meter" (optional) on Update tractor hours; sent after the reading is saved, with "Send the photo again" if it fails. History shows "Meter photo". | – | Usage tractor page and workspace panel link the photo. |
| Step bar on a booking card | – (worked out from the status in the app; the booking screen still shows the exact 14 steps) | 14-segment bar on each booking card, not on cancelled ones. | – | – |

Mechanic averages (`mechanics.rating_avg`, `rating_count`) are recomputed from visible reviews on every add, hide or
show. Tests: `backend/test/deck-next-features.e2e-spec.ts`, `apps/customer_app/test/deck_features_test.dart`,
`apps/mechanic_app/test/inspection_checklist_test.dart`.

### Deck "Later" items (2026-12-14)

- **Live map while the mechanic is on the way.** `PUT mechanic/jobs/:id/location { lat, lng, accuracyM? }`, only while the
  booking is `EN_ROUTE` (else 409 `LOCATION_NOT_NEEDED`). Only the latest point is kept (`job_records.live_*`, migration
  `20261214120000_live_mechanic_location`), never a trail, not audited per point, and cleared on arrival. The booking view
  gives `job.liveLocation` only while `EN_ROUTE` and the point is under 15 minutes old. The mechanic app sends a point on
  the first 6-second poll after setting off and then about every 30 seconds, **only while the job screen is open**
  (no background location); it says so, and shows a warning when the phone cannot get a fix. Customer app: map card
  (OpenStreetMap tiles, credit shown) with the mechanic, the farm pin, straight-line distance and the point's age.
  Dashboard: a notice with "See where they are".
- **Hour readings without internet.** A reading that fails for lack of network is kept on the phone
  (`flutter_secure_storage`, key `tractorcare.pending_hour_readings`) with its `clientRef`, so a resend saves it once.
  Home shows "Readings saved on your phone", tries on opening and every minute, and has "Send now". A reading the
  server will only take with a check (unusual rise) or refuses stays with the reason: "Yes, save it" / "Remove it". The
  meter photo is not kept offline (said on screen).
- **More than one saved place** was already live (Profile > Saved places).
