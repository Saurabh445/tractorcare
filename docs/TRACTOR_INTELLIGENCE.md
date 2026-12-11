# Tractor Intelligence

Written 2026-12-09. One database, one API, three interfaces. A customer picks a tractor from the catalogue; from then on the
oil and coolant figures, filters (with original, aftermarket and interchange part numbers and approximate prices), service
intervals and reminders for that tractor are looked up for them, shown to the mechanic when a booking is assigned, and managed
by an admin. The data starts from three supplied workbooks and stays traceable to them.

**What it does not do:** it does not invent anything. A figure the sheets do not give is shown as unknown. A part is never
called compatible because its name looks similar. Everything imported starts as **not verified** and every screen says so
until a person checks it against the manufacturer's own documents and marks it verified.

## 1. Where the data comes from

The three workbooks are kept in `database/seeds/data/tractor-intelligence/`. A workbook is recognised by its column headings,
not by its file name or the order of its worksheets.

| Workbook | Worksheet (used as) | What was read |
|---|---|---|
| `Indian_Tractor_Brands_And_Models_List.xlsx` | Indian Tractor Brands & Models (data); Brand Summary (cross-check only) | 30 series rows (HP range, 2WD / 4WD, model names) → 31 series, 195 model names |
| `Indian_Tractor_Oil_Coolant_Capacity_Chart.xlsx` | Oil & Coolant Capacity List (data); Oil Grades & Schedule (data) | 20 model groups with engine oil, transmission/hydraulic oil, steering oil, brake fluid, coolant and grease lines; 5 service intervals |
| `Indian_Tractor_Filter_Interchange_Price_List-v3.xlsx` | Master Filter Interchange (data); Brand Summary (cross-check only); Fitment & Service Tips (data) | 45 filter rows, each with OEM, aftermarket and interchange numbers, an approximate price and notes; 4 service tips |

Every row keeps the **file, worksheet and row** it came from, and the original cell text (for example the OEM, aftermarket,
interchange and notes cells of a filter row are stored exactly as supplied next to the parts parsed from them).

Right now the development database holds 20 brands, 31 series, 212 models (the catalogue already had some), 45 filter rows,
20 oil and coolant groups, 9 service intervals and 14 names in the sheets that match no model.

## 2. How a spreadsheet row is tied to a tractor

A row names models as text ("275 DI, 475 DI, 575 DI (Bhumiputra / Sarpanch)"). The importer ties each name to a catalogue
model and records **how sure it is**. This is shown to every user, and every tie that is not exact carries a warning.

| Tie | Meaning | Shown as |
|---|---|---|
| EXACT | The sheet names the model the way the catalogue does | no warning on the tie |
| FAMILY | A similar name ("575 DI" for "575 DI XP Plus") | "…is listed for a similar model name, not exactly this one. Verify it fits before using it." |
| GROUP | A whole brand or series ("Mahindra, Swaraj, Massey") | "…is listed for a group of models that includes this one, not this exact model. Verify it fits before using it." |
| UNMATCHED | The sheet names a model the catalogue does not have | not offered for any tractor; listed in the dashboard for an admin |

Names the sheets disagree on are never merged silently. An admin links an unmatched name to a model (or adds the model), and
**that link survives later imports** (`is_manual`).

## 3. Verification and the protection of data

* Every filter row, oil and coolant group, service interval and model specification has a status: `UNVERIFIED`,
  `NEEDS_REVIEW` or `VERIFIED`.
* **An import never overwrites a verified record**; it counts it as "verified, left alone" in the report.
* Editing a verified record by hand puts it back to `NEEDS_REVIEW`.
* Verifying needs a **note of at least 5 characters** saying what it was checked against (database CHECK
  `*_verified_needs_note_check`).
* Model specifications are verified from the maker's own page; the link is stored and a verified specification always has one
  (`docs/TRACTOR_SOURCES.md`). Where there is none the apps show **"Specifications not yet verified."**
* Quantities, intervals and prices from the sheets are labelled **indicative** wherever they appear; prices are labelled
  "approximate, not a quotation".

## 4. Database

Migrations `20261209150000_tractor_intelligence` and `20261209160000_intelligence_group_fitments` (applied with
`npm run db:deploy`; nothing was dropped or reset). Schema file: `database/schema/intelligence.prisma`. Normalised: no table
holds a blob of the sheet.

| Table | Holds |
|---|---|
| `import_runs`, `import_run_sheets`, `import_issues` | every import: file name and SHA-256, who, when, dry run or not, counts, each worksheet and how it was used, each issue with sheet and row |
| `tractor_series` | a series of a brand: HP range, 2WD / 4WD availability, source |
| `filter_entries` | one row of the filter sheet: kind, type, original cells, approximate price, replace-every hours, verification |
| `filter_part_references` | each OEM / aftermarket / interchange number of a row: brand, part number, price, note, "in a set" |
| `filter_fitments` | the tie of a filter row to a model, brand or unmatched name, with its tier |
| `fluid_groups`, `fluid_capacities`, `fluid_group_models` | an oil and coolant row; its fluid lines (grade, litres, hours); its ties to models |
| `maintenance_schedules` | general service intervals (oil change, filters, ...), hours and/or months |
| `tractor_hour_readings` | the meter, by customer or mechanic, never going backwards |
| `tractor_service_records` | what was serviced or replaced, when, at how many hours, by whom, with the part |

Added to existing tables: `tractor_brands.manufacturer`; `tractor_models` (`series_id`, `name_note`, `name_derived`,
`source_file` / `source_sheet` / `source_row` / `source_text`, `import_run_id`, `verification_status`); `tractors.drive_type`
and `tractors.engine_hours_updated_at`. An estimate line's existing `quotation_items.spare_part_id` is now filled when the
mechanic picks the part from the compatible list. 16 hand-written CHECK constraints guard the rules above (see
`DATABASE_DESIGN.md` §6).

## 5. Importing

Three ways, all through the same code (`intelligence-import.ts`), all repeatable:

* **Seed (permanent data):** `npm run db:seed:intelligence [-- --dry-run] [--file a.xlsx]`. Reads the three workbooks in
  dependency order: brands and models first (it builds the catalogue the others are tied to), then oil and coolant, then
  filters.
* **Dashboard:** *Tractor Intelligence > Imports*: choose a file, **Check the file** (a dry run: reports, saves nothing), then
  **Import**.
* **API:** `POST /api/v1/admin/intelligence/imports[?dryRun=true]` with the raw `.xlsx` as the body and an `X-File-Name` header.

Rules: an unchanged row changes nothing; a changed row is updated; a new row is added; **nothing is deleted**; a verified record
is skipped. The report says, per kind of record, how many were created, updated, unchanged and skipped. A file that is not a
workbook, or not one of the three lists, is refused (`422`).

A dry run rolls back each file before the next, so a dry run of the second or third file does not see models the first would
add; expect more "not found" ties than in a real run.

Deployment order on a fresh database: `npm run db:deploy`, `npm run db:seed`, `npm run db:seed:tractors`,
`npm run db:seed:intelligence`.

## 6. Reminders

Rule (`reminders.ts`, with unit tests): a service is **due** when the meter reaches the lower end of its interval since the last
service record, **overdue** once it passes the upper end; if an interval is in months, the date comes from the last service
date, and the worse of hours and date wins. With no earlier service the status is `NO_HISTORY`; with no meter reading,
`NO_HOURS`. **No date is ever guessed.** The interval used is, in order: the tractor's own row (oil change: its oil chart row;
filter: its filter row), then the general schedule. Each reminder says where its interval came from.

The **general inspection** interval is in none of the sheets, so it is **not set**. No inspection reminder is shown until an
admin sets it (*Service intervals > Set interval*). The same goes for a "due soon" lead time. See `PLACEHOLDERS.md`.

## 7. API

Customer (`customer/tractors/:id/...`, own tractors only): `GET profile`, `PUT hours`. Registering or editing a tractor
(`POST customer/tractors`, `PATCH customer/tractors/:id`) applies one more rule: a catalogue version that is plainly 2WD or
4WD is never attached to a tractor the customer says is the other. If the model's only version is a 2WD one and the tractor is
4WD, the tractor is saved with **no version** (so no specification is attached and the profile says "Specifications not yet
verified."); naming such a version by hand is refused with `422 TRACTOR_VARIANT_DRIVE_MISMATCH`; changing a tractor's drive
type lets a contradicting version go.
Catalogue: `GET /catalogue/tractor-brands` returns brands with series, models, drive types and variants.
Mechanic (assigned jobs only): the booking detail carries `tractorIntelligence`; `GET /mechanic/spare-parts` (search by part
number, brand, model, kind); `PUT /mechanic/jobs/:id/tractor-hours`; `POST /mechanic/jobs/:id/service-records`; an estimate
line may carry `sparePartId`.
Admin (`/admin/intelligence/...`, permissions `catalogue.read` / `catalogue.write`): `summary`; `series`, `models` (list, add,
profile preview); `tractors/:id/profile`; `parts`; `filters` (list, detail, edit), `references` (add, correct, remove);
`fluids`, `fluid-lines`; `schedules`; `unmapped` and `unmapped/:kind/:id/link`; `fitments`; `:kind/:id/verify|unverify`;
`imports` (list, detail, upload). Lists take `page`, `pageSize` (max 100) and filters, and return
`{ items, total, page, pageSize }`.

## 8. What each interface does

**Customer app.** *My tractors > Add tractor*: brand > series > model > 2WD / 4WD (asked only where the series comes in both)
> version > year, then the tractor's photos. Nothing about the engine is typed. The tractor's profile has four tabs: Overview,
Engine & fluids, Parts & filters, Maintenance (reminders, service history, running hours with a "never down" update). Notices:
"Specifications not yet verified." and the indicative-figures warning.

**Mechanic app.** When an admin assigns a booking, its job page has a **Tractor Intelligence** card by itself: the same four
tabs (A overview, B engine and fluids, C parts and filters with OEM / aftermarket / interchange numbers and approximate prices,
D maintenance and history). *Search all parts* opens the spare-parts finder (by part number, brand or model, filter by kind).
*Add to estimate* puts a compatible part into the estimate with its catalogue part id, only once the mechanic is inspecting or
working. The mechanic can update the meter (never down) and record what was replaced.

**Admin dashboard.** *Tractor Intelligence* with seven tabs: Overview (what is imported, verified, unmatched; inspection interval
status), Models (search, filter, add, preview the profile a tractor of that model would get, picture), Series, Filters & parts
(list, detail with the original cells, part numbers add / correct / remove, models tied, edit, verify), Oil & coolant (per-line
correction, models, verify), Service intervals (change, set the missing ones, verify), Unmatched models (link by hand), Imports
(upload with check-only, history, one import's worksheets, fingerprint and issues). Every record shows its file, worksheet and
row.

## 9. How it was verified

| Check | What it proves |
|---|---|
| `npm run verify` | schema naming, drift, typecheck, lint, build, unit tests, e2e tests (`backend/test/tractor-intelligence.e2e-spec.ts`: import all three workbooks, repeat, dry run, refusals, provenance, profile, booking > manual assignment > mechanic profile > finder > estimate > hours > reminders, admin management, verified data protected) |
| `npm run verify:flutter` | analyzer and widget tests for the shared package and both apps |
| `npm run verify:admin` | dashboard typecheck, lint, production build |
| `node scripts/e2e/intelligence-check.mjs` | the live API and dev database, end to end (imports again, brand > series > model, register a tractor, profile, booking, manual assignment, mechanic's profile, finder, estimate, hours, reminders, the same data in the three views): 60 checks; then `--after-restart` after restarting the backend: 8 checks. Each run books one more test job on a later day (a finished job keeps its mechanic's slot) and leaves it COMPLETED. Demo codes are limited to 5 an hour per phone, so a run after several others may have to wait |
| `node scripts/e2e/intelligence-dashboard.mjs` | the dashboard section in a real browser, including the import screen: 32 checks |
| `node scripts/e2e/intelligence-apps.mjs` | the customer and mechanic screens in a real browser against the live database: 23 checks. It reads the screen the way a screen reader does, so it also proves part numbers are exposed to assistive technology |

Last run 2026-12-09: unit 234, backend e2e 494 (18 files), Flutter 44 shared + 31 customer + 30 mechanic, all live checks above passing.

## 10. What the supplied sheets got wrong or left open

These are reported, not fixed silently:

* **Model names differ between sheets** ("575 DI" vs "575 DI XP Plus", "Yuvo 275" vs "Yuvo Tech+ 275"): handled as FAMILY ties.
* **Group and wildcard cells** ("Mahindra, Swaraj, Massey, Sonalika, Eicher", "Latest Euro & EPI"): kept as GROUP / unmatched, never expanded.
* The brands sheet says "140+ models"; 195 names were read.
* **Names that match no model:** 14, for example B275, Yuvo 575 DI, Arjun 445 DI, 90RX, "35", Ford 3600, 4455 BT, 130 DI,
  DI 750 III Sikander. Listed under *Unmatched models* for an admin.
* A Mahindra kit's OEM cell ("006000455F1-KIT") looks like a label, not a part number: kept as supplied, flagged.
* "Elofic" is listed with no number in places: kept as a brand with no number.
* Ambiguous slash text ("575 DI / Jivo", "5310 GearPro / Trem-IV"): kept as written.
* "2WD / 4WD" is given per series only, with no per-model HP: the app asks 2WD or 4WD only where the series offers both.
* No general-inspection interval anywhere.
