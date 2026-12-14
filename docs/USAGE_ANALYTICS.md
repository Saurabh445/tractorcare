# Engine-hour readings and Tractor Usage Analytics

Added 2026-12-13. This feature collects hour-meter readings from customers and mechanics, keeps every one of them, and
shows them to admins as fleet analytics at `/usage` in the dashboard. Nothing is estimated unless it says so, and nothing
is ever filled in: a tractor with no reading shows "not given".

## 1. Readings: the rules

A reading is what the **hour meter** showed. It is not how long the customer has owned the tractor.

Every reading is a row in `tractor_hour_readings`. The row holds:

- the tractor and the customer;
- the reading, the previous reading and the difference between them;
- `reading_at` (when the meter showed it) and `created_at` (when it was saved);
- who recorded it: source CUSTOMER / MECHANIC / ADMIN;
- why it was taken: origin REGISTRATION / UPDATE / SERVICE / CORRECTION;
- its state: status ACTIVE / CORRECTED / VOIDED, and verification UNVERIFIED / VERIFIED;
- a flag reason, review fields, and a `clientRef`.

`tractors.engine_hours` always equals the latest ACTIVE reading.

The rules live in `backend/src/modules/tractor-intelligence/hour-rules.ts` (pure functions) and `hour-readings.ts`.

- **Numbers:** a reading must be 0 or more, at most one decimal place, and at most 200,000.
- **No going backwards.** A reading below the latest one gets 422 `ENGINE_HOURS_LOWER`. A mistake is fixed by a
  *correction*: the wrong reading becomes CORRECTED and stays visible, crossed out, and a new CORRECTION reading takes its
  place. A customer may correct only their own latest reading, and not one recorded by a mechanic. An admin may correct
  any ACTIVE reading, withdraw one (VOIDED, a reason is required), or mark one verified. After any of these changes,
  "previous" and "difference" are recomputed along the history.
- **Unusual rises.** A rise larger than the clock hours since the last reading is impossible. A rise above
  `usage.warn_hours_per_day` on average is suspicious. In both cases the app first gets 422 `HOURS_CONFIRM_REQUIRED`
  with `context.warning`. If the person confirms, the reading is saved with a `flag_reason`, and admins see it as
  "To review". Mechanics are not asked to confirm, but their readings are flagged the same way.
- **Duplicates.** Each submission carries a `clientRef`. Resending the same one returns the first reading with
  `duplicate: true`. The same value from the same source within 10 minutes also counts as a duplicate.
- **Concurrency.** The tractor row is locked (`SELECT … FOR UPDATE`) while a reading is checked and saved.
- **Database constraints:** hours ≥ 0; a CORRECTION needs the reading it corrects and a reason; VOIDED needs a note.

### Legacy figures

Three demo tractors carry 1,200 h figures that were saved before reading dates were kept. They have no history row and no
date, and they show as "date not known" and out of date. They are never given a made-up date.

## 2. Customer app

- **Add a tractor:** a "Current Engine Hours (Hours)" field, with help text saying it is the hour-meter reading.
- **Home:** an "Update Tractor Hours" card. The screen lists the customer's tractors and shows the last reading and its
  date. The customer types the new reading, confirms an unusual rise if asked, and sees a confirmation.
- **History:** each reading shows its difference and who gave it. The customer can correct their latest reading,
  with a reason.
- **Code and routes:** `apps/customer_app/lib/features/hours_screen.dart`; routes `/hours` and `/tractors/:id/hours`.

## 3. Dashboard: `/usage` and `/usage/tractors/:id`

Aggregate figures need `reports.view`. The records table, the tractor profile and the CSV export need `reports.view`
plus `customers.read`. Correcting, withdrawing or verifying a reading needs `usage.manage`.

**Filters.** Filters are kept in the address, so a view can be bookmarked, and "Reset filters" clears them. You can
filter by:

- brand, model and variant;
- HP;
- year made and year bought;
- hour range;
- state and district;
- date added and date of last reading;
- service history;
- customer status;
- reading state.

**KPIs.** Registered tractors, brands, recorded engine hours (the sum of each tractor's latest reading), updated
recently, and requiring attention (readings to review plus tractors with maintenance due, each tractor counted once).

**Main chart.** Engine hours on the x-axis, one row per brand. It has three views:

- each tractor as a dot (hollow means out of date; click a dot to open the tractor);
- spread by brand (lowest, middle half, median, highest);
- count by range, stacked by brand (click a bar to filter to that range).

Range boundaries are drawn as guides.

**Other sections:**

- brand vs median hours, and the age of the latest reading;
- tabs for models, horsepower, service history (jobs against hours, service records by range), maintenance (the same
  rules as the apps; unverified intervals are marked), spare parts (fitted vs proposed by range) and geography;
- readings over time: per day, week or month, comparison with the previous period of the same length, actual recorded
  differences, an estimated hours-a-day figure (labelled *Estimate*; it needs gaps of at least one day), tractors with
  increasing use, and tractors not updated.

**Records table.** Search, sort and paging, plus CSV export. The export guards against formula injection and is
audited as `usage.export`.

**Tractor profile.** Details, current and first reading, a timeline chart, and the full reading history with
correct / withdraw / verify. Also gaps between readings (marked *Calculated*), maintenance, service history,
bookings and parts.

**Colours.** Brand colours use a validated 8-colour order, assigned by each brand's position in the unfiltered list,
so a brand keeps its colour under any filter. A 9th brand and later ones are grey. Every chart has a "View as table"
switch.

### 3a. Interactive workspace (added 2026-12-13)

**Hover and touch on the main chart.** Pointing at a dot enlarges it, lifts it with a shadow, draws a copy above its
neighbours, and highlights its brand in the legend (other brands fade). The tooltip is measured and kept inside the
chart. It shows:

- brand, model, variant and HP;
- the hours (what they mean depends on the time range below);
- owner, registration, date of the reading and location. These need `customers.read` and the API leaves them out
  otherwise.

On touch, the first tap pins the tooltip and a second tap opens the tractor. The dots are one memoised layer with a
single delegated handler, so hovering does not re-render thousands of circles. Reduced-motion turns the animation off.

**Side panel.** Clicking a dot or a table row opens a panel with:

- the tractor, owner and contact (link to the customer);
- the full engine-hour history;
- upcoming maintenance, service records, spare parts and bookings;
- "Select for a notification".

**View Complete Tractor Profile** goes to the existing `/usage/tractors/:id`. There is no second profile page.

**Time range.** The presets are All time, Today, Last 7 days, 30 days, 3, 6 and 12 months, or Custom From/To. Dates
are India time and inclusive. Four separate selections, each with its own count:

| Selection | Tractors | Hours shown |
|---|---|---|
| Registered in the period | added to the platform in the range | current reading |
| With a reading in the period | at least one active reading *dated* in the range (registration readings count) | latest reading inside the range |
| Updated in the period | at least one active reading in the range that is not the registration reading | latest such reading |
| Not updated in the period | added before the range ended, with no update in it | latest active reading before the range ended |

No reading is ever carried in or assumed for a range. A tractor whose only figure is an undated legacy one has no
hours for any range. The time range is in the address with the other filters. The readings-over-time tab starts on
the same dates.

**Brand and model counts.** The brand and model charts switch between *Tractors* (count) and *Median hours*.

**Records table.** Columns:

- Tractor ID and registration;
- customer;
- brand, model and HP;
- engine hours and last reading update;
- location;
- service status (Maintenance due / Serviced on … / No service yet);
- view.

You can search by ID, customer, phone, registration or model, sort by hours, update date and others, filter with the
bar above, page through results and export CSV. Clicking a row opens the side panel.

**Selection.** You can:

- tick rows, or use the header box for the current page, or "Select this page";
- choose "Select all N matching", which asks first and takes the exact ids from the server, up to 5,000;
- clear the selection.

The selection survives paging and sorting. It is cleared, with a notice, when the filters or the search change. A
bar shows the number of tractors selected and of unique customers.

**Send Notification** (needs `notifications.send`) hands the selection to the existing message editor
(`/messaging/campaigns/new?from=usage`) through session storage, which lasts for that tab and two hours. See
`RECOMMENDATIONS_AND_MESSAGING.md` → "From usage analytics".

## 4. API

| Route | Use |
|---|---|
| `PUT customer/tractors/:id/hours` `{hours, clientRef?, confirm?}` | add a reading |
| `GET customer/tractors/:id/hours?page=` | latest reading and history |
| `POST customer/tractors/:id/hours/:readingId/correct` `{hours, reason}` | customer correction |
| `GET admin/usage-analytics/options \| overview \| service \| trends` | aggregates, computed in SQL; every filter is a query parameter |
| `GET admin/usage-analytics/tractors`, `tractors.csv`, `tractors/:id` | records, export, profile |
| `POST admin/usage-analytics/readings/:id/correct \| void \| verify` | reviews, audit-logged |
| `GET admin/usage-analytics/period-summary?periodFrom&periodTo&…` | the four counts for a range (`reports.view`) |
| `GET admin/usage-analytics/tractors/ids?…` | every matching id + unique customers, cap 5,000 (`reports.view` + `customers.read`) |
| any of the above `&periodFrom=&periodTo=&periodBasis=registered\|reading\|updated\|not_updated` | a time range; both dates required, From ≤ To, else 400 |

Mechanic job readings (`mechanicRecordsHours`, job completion) go through the same `recordReading`.

## 5. Settings

The settings are `usage.hour_ranges`, `usage.hp_ranges`, `usage.stale_after_days` and `usage.warn_hours_per_day`, in
*Settings → Usage analytics*. While they are unset, documented stand-ins are used, and the page says so (see
`docs/PLACEHOLDERS.md`).

## 6. Tests

- **Unit tests:** `hour-rules.spec.ts` and `settings.registry.spec.ts`.
- **API end-to-end tests:** `backend/test/usage-analytics.e2e-spec.ts` (20 tests, including time ranges, the owner field per permission, the id list and the hand-over preview), plus the updated
  `tractor-intelligence.e2e-spec.ts`.
- **Flutter tests:** `apps/customer_app/test/tractor_intelligence_test.dart`, "Update tractor hours from Home".
- **Workspace and notifications live check:** `node scripts/e2e/usage-notify-check.mjs`: a reading, then hover, panel, profile, time range, selection, Send Notification with a standard template, the confirmation, the tracking page and the inbox. **Each run adds a +2.5 h reading and SENDS one real custom message** to TICHECK0001's owner (a demo customer); it also creates and cancels one recommendation. The customer session is kept in `storage/e2e/.un-customer-session.json` (git-ignored) because sign-in codes are limited to 5 an hour.
- **Live check:** `node scripts/e2e/usage-analytics-check.mjs` (30 checks). The customer sends a reading, the admin API
  shows it, and the dashboard is checked in Chrome. **Each run adds one real reading of +2.5 h** to the customer's test
  tractor TICHECK0001.

## 7. Later: predictive maintenance

The history needed for predictions now exists: dated readings, intervals, and verification status. No predictions are
made yet. The only estimate shown is the labelled median of hours a day.
