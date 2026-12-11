# Scripts

| Script | Purpose |
|---|---|
| `dev-run.mjs` | runs a command with the project's `.env`; `--test-db` points it at `tractor_platform_test` and refuses any database whose name does not end in `_test` |
| `init-env.mjs` | `npm run setup:env`: creates `.env` with one generated password everywhere it is needed; never overwrites, never prints it |
| `demo-data.mjs` | `npm run db:seed:demo`: an invented demo world through the real API (development only; everything is labelled "(demo)") |
| `serve-web.mjs` | `npm run serve:customer` / `serve:mechanic`: serves a built Flutter web app on the port the backend's CORS list allows |
| `flutter-check.mjs` | `npm run verify:flutter`: `flutter analyze` and `flutter test` in the shared package and both apps |
| `e2e/journey.mjs` | one job from booking to paid invoice across both apps and the API, in headless Chrome (see `docs/APPS_AND_INTEGRATION.md`) |
| `e2e/intelligence-check.mjs` | Tractor Intelligence over HTTP against the live API and dev database: import the three workbooks again (nothing duplicated), pick brand > series > model, register a test tractor, profile, booking, manual assignment, the mechanic's profile, finder, estimate, hours, reminders, and the same data in all three views. Run again with `--after-restart` after restarting the backend to prove persistence. Leaves one completed test booking and one test tractor ("TI CHECK 0001"), both labelled as tests |
| `e2e/intelligence-dashboard.mjs` | the dashboard's Tractor Intelligence section in a real browser (every tab, search, a detail page, the import screen with a check-only run and a repeat import that must change nothing); fails on any console error or failed API call. Never verifies or edits a record |
| `e2e/intelligence-apps.mjs` | the Tractor Intelligence screens of the customer and mechanic Flutter web builds in a real browser, compared with what the database says (run `intelligence-check.mjs` first) |
| `check-schema-naming.mjs` | `npm run check:schema`: every Prisma model/enum has a snake_case `@@map`, every multi-word field a matching `@map` |

All are plain Node with no extra dependencies beyond the repo's `dotenv`. They do not build shell strings from file paths, so
the space in `D:\tractor app` is safe.
