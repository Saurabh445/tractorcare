# Tractor specifications: what is verified, and how

**Status (2026-12-09): 5 of 60 variants verified. The other 55 are unverified and say so everywhere they are shown.**

## The rule

A specification is *verified* only when:

1. its figures were read from the **manufacturer's own website** (never a dealer, blog, marketplace or search snippet);
2. the exact page address is stored with it (`tractor_specs.source_url`, an `https://` link) and the day it was read
   (`verified_at`);
3. **only figures that page states are stored.** Anything it does not state stays blank, and any figure the page gives
   only as a range (for example "46-50 HP" for a whole model family) is kept as a labelled extra row, never as a single
   number; and
4. where the page contradicts itself, the specification table is followed and the contradiction is written in the
   entry's notes.

The database enforces rule 2: a verified specification without an `https` link is rejected by a `CHECK` constraint, and the
API returns `SPEC_SOURCE_REQUIRED` with a readable message before it gets that far. Specifications marked verified
*before* links existed (none in the development data) are flagged "verified, no source link recorded" rather than
silently changed.

Verified data lives in `database/seeds/data/tractors-verified.json` (one entry per variant: `verified`, `sourceUrl`,
`checkedOn`, `spec`). Load it with:

```powershell
npm run db:seed:tractors -- --file ../database/seeds/data/tractors-verified.json
```

A verified entry **replaces** the whole specification, so a number from the earlier unverified list cannot survive next to
verified ones. It never overwrites a specification someone verified against a *different* link, and running it twice is
harmless. A unit test keeps the file honest: every entry needs a link on a manufacturer site (a listed host, not a
`dealer.` sub-domain), a check date, and no duplicate pages.

## Verified so far

| Variant (as in the catalogue) | Source page (read 2026-12-09) | Notes on that page |
|---|---|---|
| Mahindra 575 DI XP Plus / 2WD (new model) | <https://www.mahindratractor.com/tractors/mahindra-575-di-xp-plus> | Power is only a family range (36-50 HP); the FAQ's 46.9 HP and the overview's 42 HP PTO are not in the table, so not recorded |
| Swaraj 744 FE / 2WD | <https://www.swarajtractors.com/swaraj-744-fe-tractor> | Power only a range (46-50 HP); torque, cooling, PTO power not stated |
| Swaraj 744 FE / 4WD | <https://www.swarajtractors.com/swaraj-744-fe-4wd-tractor> | Tyre headings say "2WD"; feature text says 12+3 gears where the table says 8+2 standard; weight identical to the 2WD page |
| Sonalika DI 745 III / Standard | <https://www.sonalika.com/tractor/di-745-iii.html> | Page is the "Sikander DLX"; no power in its table (title says both 45 and 50 HP); air cleaner and clutch differ between table and text |
| Eicher 380 / Standard | <https://eichertractors.in/eichertractors/eicher-tractor-380> | Lift published in kgf; torque, rated speed, air filter not stated; page says specifications are subject to revision |

## Tried and not verified

| Model | Why |
|---|---|
| John Deere 5050 D (both Deere India pages) | The specification tables load with JavaScript; a plain page fetch returns only the title. Needs a browser-based read or the printed brochure |
| New Holland 3630 TX Super | The "Technical Specifications" block is an image or script-loaded; only feature bullets (engine family, gearbox, 1700 kg lift) were readable, which is not a specification table |
| Kubota MU4501 | No Kubota India product page turned up; only global press releases and technical reports that do not tie figures to this model |

Search-engine summaries of these pages were **not** used: they disagreed with each other (for example 8F+2R vs 12F+3R for
the same Eicher variant, or 1500 vs 2000 kg lift for different Mahindra 575 variants).

## Adding more

1. Find the model's page on the manufacturer's own site and read its specification section.
2. Copy only what it states into a new entry in `tractors-verified.json` (field names are in
   `backend/src/modules/tractors/spec-fields.ts`); put ranges and options in `extra`; note contradictions in `notes`.
3. Add the manufacturer's host to `OFFICIAL_HOSTS` in `tractor-import.spec.ts` if it is new.
4. `npm run verify`, then load it (command above). The dashboard's import screen also accepts the same file format.

Matching is by name: use the catalogue's existing model and variant names so the verified figures replace the guess
instead of adding a duplicate. A page that covers one sub-version of a model (a *Sikander DLX*, a *PRIMA G3*) is noted in
`source`/`notes`, since the catalogue's variants are only 2WD/4WD/Standard.
