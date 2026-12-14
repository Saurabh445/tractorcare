# Placeholders, provisional values and open decisions

Anything that stands in for a real business decision is listed here, so nothing provisional is mistaken for policy.
Rule: **no business default is hardcoded in code.** A stand-in lives in the database (flagged `is_provisional`) or in a
seed file, is editable by an admin, and appears below with the question that retires it.

Updated: 2026-12-09 (manual assignment and tractor catalogue).

## A. Seeded and provisional (in the database, flagged, admin-editable)

| Item | Where | Current value | Question to settle it |
|---|---|---|---|
| Product name | setting `brand.name` + the two SVGs in `packages/design_system/brand/` | `TractorMitra` | final name and logo |
| Platform commission | `commission_rules` (one `GLOBAL` rule, `is_provisional`) | 15%, applies to labour and service charges only | commission model: rate, what it applies to (parts?), per-category or per-mechanic rates |
| Assignment mode | setting `dispatch.mode` | `manual` (an admin picks the mechanic). Unset or unknown also means manual | owner decision, 2026-12-08: manual for now. Switch to `automatic` only when the owner decides; the offer timings below then apply |
| Job-offer expiry | setting `dispatch.offer_ttl_seconds` | 120 s (used only in automatic mode) | how long a mechanic should have to accept |
| Tractor Intelligence data from the three supplied workbooks | tables `filter_entries`, `fluid_groups`, `maintenance_schedules`, `tractor_models` (`verification_status`) | 45 filter rows, 20 oil and coolant groups and 9 service intervals, **all UNVERIFIED**. Every screen that shows them says so | someone checks each against the manufacturer's manual for the exact model and marks it verified in the dashboard (*Tractor Intelligence*), with a note of what it was checked against. Imports never overwrite a verified record. See `docs/TRACTOR_INTELLIGENCE.md` |
| Terms and Privacy Policy versions | settings `legal.terms_version`, `legal.privacy_version` | `draft` | no Terms or Privacy Policy text exists yet. Registration records acceptance against these labels, so set real versions when the documents exist (needs a lawyer, not engineering) |

## B. Seeded as a convenience (editable, not business policy)

| Item | Where | Note |
|---|---|---|
| 13 service categories | `service_categories` | exactly the list in the product brief, in its order |
| Tractor catalogue: 16 brands, 47 models, 59 variants with specifications | `tractor_brands`, `tractor_models`, `tractor_variants`, `tractor_specs`; file `database/seeds/data/tractors-india.json`, loaded by `npm run db:seed:tractors` | **UNVERIFIED.** The brief named no brands. The file's own header says the figures were compiled from memory of makers' headline numbers and not checked against current brochures. Someone who knows these tractors must verify every figure (or replace the file) before real users rely on it; the dashboard's tractor catalogue lets an admin correct entries one by one |
| Spare parts and which tractors they fit | `/tractors/parts` in the dashboard | none seeded: parts and fitments are entered by an admin |
| 4 time slots (8-11, 11-2, 2-5, 5-7) | `time_slots` | stand-ins for real working hours |

Seeds fill an empty table once and never overwrite or resurrect what an admin later changed.

## C. Deliberately NOT set: needs a business decision before the feature that uses it

No number has been invented for these. The code treats an unset value as "not configured" and the admin dashboard
must make the owner set them (Phase 3A settings screen, Phase 3C/3D features).

| Item | Needed by | Question |
|---|---|---|
| Service prices and pricing rules | Phase 3B | per service, per tractor model or horsepower band? |
| Tax rates (GST) | Phase 3B/3D | which rates, on which items, who is the invoicing entity |
| Cancellation windows and fees | Phase 3C | free-cancel period, fee schedule, rules after a mechanic is assigned |
| Reschedule limits | Phase 3C | how many, how late |
| Emergency booking cap | Phase 3C | maximum emergency charge or radius, if any |
| Quotation validity | Phase 3C | how long a sent quotation stays approvable |
| Invoice issuer and its legal details | Phase 3D | does the platform or the mechanic issue the invoice (changes GST handling); legal name, address, tax id |
| Settlement cycle | Phase 3D | weekly or other; minimum payout |
| General inspection interval | Tractor Intelligence reminders | how many hours and/or months between general inspections? None of the three supplied sheets gives one, so **none is set** and no inspection reminder is shown. An admin sets it under *Tractor Intelligence > Service intervals* |
| "Service due soon" lead time | Tractor Intelligence reminders | how many hours or days before a service falls due should the apps start warning? Today a service shows as OK, due (at the lower end of its interval) or overdue (past the upper end), with no early warning |
| Spreadsheet model names that match no catalogue model | Tractor Intelligence | 14 names (for example B275, Yuvo 575 DI, Arjun 445 DI, 90RX, Ford 3600, 4455 BT) are listed under *Unmatched models*. For each: link it to the right model, add the model, or leave it. Nothing is guessed |

These correspond to the open questions in `docs/ARCHITECTURE.md` §15: **Q6** (invoice issuer), **Q7** (initial
policies) and **Q9** (pilot geography, which drives tax setup and languages). **Q8** (brand) is covered in sections A and D.

### Approved default, not yet in the database

| Item | Approved default (D3) | State |
|---|---|---|
| Who bears payment-gateway fees | the platform | no setting exists yet because payments arrive in Phase 3D; it will be seeded then as a provisional setting. D3 also approved 0% commission on parts, which the seeded rule already reflects |

## D. Temporary by design (works, but replace before launch)

| Item | Detail |
|---|---|
| Brand colours | `primary`, `onPrimary`, `background`, `surface` are decided; all other tokens are derived |
| Typeface | no font bundled yet: web falls back to the system stack, Flutter to the platform default |
| Logo | plain text wordmark and monogram; not final art |

## E. Development-only mechanisms planned (each will be labelled in the UI where it appears)

| Mechanism | Phase | Guard |
|---|---|---|
| OTP login with a fixed development code | 3A **built** | `AUTH_MODE=dev` + `DEV_OTP_CODE`. Startup aborts when `NODE_ENV=production`. `GET /public/config` and the OTP response carry `devMode: true` and a `devNotice` that every app must show. With `AUTH_MODE=sms` no vendor exists, so requesting a code returns 503 `SMS_PROVIDER_NOT_CONFIGURED` |
| Simulated online payments | 3D **built** | the customer app shows "Test mode" and a "Pay online" button that only exists while `PAYMENTS_MODE=simulated`; only on an explicit press; stored with `is_simulated = true`; the database rejects a mismatch (`payments_simulated_flag_check`); never seeded; excluded from real revenue figures |
| Push notifications | 6 | in-app notifications **built** (M3, `docs/NOTIFICATIONS.md`); the server SENDER is built (FCM HTTP v1, 2026-12-11) but off until `FCM_SERVICE_ACCOUNT_FILE` is set. The apps do not register a token yet: needs the owner's Firebase project and `google-services.json`. The apps poll every 10 to 15 seconds while open; a closed app learns nothing until reopened |
| Demo data (`npm run db:seed:demo`) | 3 **built** | invented names ("(demo)"), prices, tax rate and Jaipur coordinates; refuses to run against a production-like environment. Delete or replace before real use |
| Demo mechanic and customer accounts | 3 **built** | phones `+9190000000xx`, sign in with the fixed development code |

## E2. Provisional choices made while building the apps

| Item | Choice | Question for the owner |
|---|---|---|
| Default country code | `+91` pre-filled before the phone number (`DEFAULT_COUNTRY_CODE`) | which market launches first (ARCHITECTURE Q9) |
| Application ids | `app.tractorcare.customer_app` and `app.tractorcare.mechanic_app` | final reverse-domain id before any store listing |
| Languages | English only | which languages, and who translates |
| Business time zone | UTC+05:30 (330 minutes) | confirm, and whether other zones are needed |
| Offer timing | each offer lasts 120 seconds; up to 3 mechanics are asked at once; first to accept wins | confirm the numbers |
| Completion code | 6 digits, valid 24 hours, 5 wrong tries then locked until re-issued | confirm |
| Commission | one global provisional 15% rule on service and labour; none on parts (D3). No screen edits it yet | real rates, per service or per mechanic |
| Payment fee bearer | the platform (D3) | confirm once a real gateway exists |
| Estimates and extra work | a mechanic's estimate has labour, part and other lines; **labour carries the tax rate set in `estimate.labour_tax_percent` (unset = 0%)**, parts and other lines carry none (D3); extra parts proposed one by one carry no tax | the real tax treatment of labour and parts, and whether a mechanic may set their own rates |
| Photo limits per booking | 6 problem, 6 before, 6 after, 10 inspection, 10 progress; captions up to 140 characters; 6 MB each; JPEG, PNG or WebP only. These are technical guard rails against abuse and runaway storage, not business policy (`backend/src/modules/bookings/booking-photos.ts`) | whether the caps suit real use, and the retention period for job pictures; video is not built |
| Same-slot rule | a finished job keeps its window occupied for that mechanic | whether a mechanic who finishes early may take another job in the same window |
| Invoice issuer | not set; invoices show "Issuer details not set" | legal name, address, tax id, who issues |
| Cancellation fees, rescheduling, refunds, reviews, complaints, coupons, inventory | not built | policies |
| Custom (quotation-required) services and emergency bookings | not built; the apps say so | pricing and dispatch rules |
| Mechanic documents (ID, licence, certificates) | no upload yet; approval is by an admin's judgement | which documents, retention |

## F. Housekeeping awaiting an explicit instruction

| Item | State |
|---|---|
| Databases `tractor_dev` and `tractor_test` | created before the names were settled; unused; kept untouched; backup in `storage/backups/`. Dropped only if you say so |
| Super Admin account | created at first start from `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` in `.env`. **The local dev database already has one (`admin@tractorcare.local`, password in your `.env`).** Choose real credentials before sharing this environment with anyone |

## Profile, help and location (added 2026-12-11)

| Item | State |
|---|---|
| Support phone / WhatsApp / email / hours | **unset**. Apps show "Not set up yet" and point people to Raise a complaint. Set them in Dashboard → Settings → Support (`support.phone`, `support.whatsapp`, `support.email`, `support.hours`) |
| Terms & Conditions / Privacy Policy URLs | **unset** (`legal.terms_url`, `legal.privacy_url`). Until set, the apps show a "being prepared" notice with factual points about how the app works. Real legal text must be written by the owner/lawyer |
| Geocoder | `GEOCODER_URL` empty = public OpenStreetMap Nominatim (usage policy: light use only). For production, use a paid provider or self-hosted Nominatim |
| Hindi translations | written by Claude in `packages/tractor_core/lib/src/i18n/hi.dart`; should be reviewed by a native speaker. Server-written texts (notifications, admin messages, dev banner) stay in the language they were written in |

## Engine-hour readings and usage analytics (added 2026-12-13)

These four settings are in *Settings → Usage analytics*. When a setting is unset, the stand-in below is used, and the
analytics page says so in a notice above the figures. See `docs/USAGE_ANALYTICS.md`.

| Setting | Stand-in used while unset | Source | Question to settle it |
|---|---|---|---|
| `usage.hour_ranges` | 500, 1000, 2000, 3000, 5000 (ranges 0–500 … 5,000+) | the owner's brief (2026-12-13) | keep, or change the range boundaries |
| `usage.hp_ranges` | 30, 40, 50 (under 30, 30–40, 40–50, 50+ HP) | **my stand-in** | which horsepower groups the business thinks in |
| `usage.stale_after_days` | 90 days (a latest reading older than this is "out of date") | **my stand-in** | how often customers should update hours |
| `usage.warn_hours_per_day` | 16 h a day (a bigger average rise is saved but flagged for review; the customer is asked to confirm first) | **my stand-in** | what daily use is plausible for this customer base |

Any rise larger than the clock time since the previous reading is always flagged, because an engine cannot run more hours
than have passed. That is physics, not a setting. Three demo tractors carry 1,200 h figures saved before reading dates
were kept. Their date is unknown, they have no history entry, and they are shown as "date not known".
