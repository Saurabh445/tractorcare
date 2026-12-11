# Design system

One look for all three interfaces (customer app, mechanic app, admin dashboard). **Status: temporary brand, real
mechanism.** The name, logo and palette can be replaced later without touching application code.

## How it works

```
packages/design_system/tokens.json          <- the only place colours, type, spacing and radii are defined
        |  npm run tokens:build
        +--> generated/tokens.css                 Tailwind 4 `@theme` block  -> admin dashboard
        +--> generated/tractorcare_tokens.dart    TcColors / TcSpace / ...   -> customer and mechanic apps
packages/design_system/brand/wordmark.svg, monogram.svg      temporary text-based logo
```

Both generated files are committed so the apps can use them without running Node. `npm run tokens:check` (part of
`npm run verify`) fails if they are stale.

## Decided brand values

Chosen by the product owner; marked `origin: decided` in `tokens.json`.

| Token | Value | Use |
|---|---|---|
| `primary` | `#2563EB` | brand blue: buttons, links, active states |
| `onPrimary` / `surface` | `#FFFFFF` | text on primary; cards, sheets, inputs |
| `background` | `#F8FAFC` | app and page background |

Everything else in `tokens.json` (hover/pressed shades, text greys, borders, success/warning/danger) is `origin: derived`:
chosen to sit well with the three decided colours and free to change.

## Accessibility is enforced, not hoped for

`npm run tokens:check` computes the WCAG contrast of the 16 text-on-background pairs the apps actually render and
fails the build below 4.5:1 (AA for body text). It also rejects a malformed colour. The tightest pair is the
decided primary on the page background, at 4.94:1. The warning and success shades were darkened from first drafts
specifically to keep a safety margin.

Other rules for every interface:

- Touch targets are at least `size.minTouchTarget` (48 dp): users may be outdoors, in gloves, on small phones.
- Never convey state by colour alone: pair a status colour with a label or icon.
- Body text is 16 px (`base`); nothing below `xs` (12 px).

## Rules for application code

1. **No literal colours, sizes or radii in app code.** Use `TcColors.primary` (Flutter) or `bg-primary` /
   `text-text-muted` (Tailwind); both come from the same tokens.
2. **The product name is data.** Show `brand.name` from platform settings (seeded as `TractorCare`, flagged
   provisional); do not type it into a screen. The only unavoidable literals are build-time strings that cannot read
   settings (web page title fallback, Android/iOS app label); they are listed in `docs/PLACEHOLDERS.md` when added.
3. **Typeface:** the web stack is `Inter, system-ui, ...`; no font file is bundled yet. Flutter uses the platform default
   until a typeface is chosen. Choosing and bundling one is a decision, not a task.

## Replacing the branding later

| To change | Do this |
|---|---|
| Product name | edit the `brand.name` setting in the admin dashboard; for fresh databases also `database/seeds/reference-data.ts`; replace the two SVGs (the name is drawn in them) |
| Logo | replace `brand/wordmark.svg` and `brand/monogram.svg` (keep the file names; apps reference them) |
| Colours | edit `tokens.json`, run `npm run tokens:build`, then `npm run tokens:check` |
| Typeface | set `typography.fontFamilyWeb`, bundle the font in each app, rebuild tokens |

The temporary logo is plain text (`Tractor` in dark slate, `Care` in brand blue) with a fixed `textLength` so it keeps its
width if the viewer substitutes a font. It is deliberately not an illustration, so nobody mistakes it for final art.

## Not built yet

The shared Flutter theme and widget kit (`ThemeData` built from `TcColors`) arrives with the customer app (Phase 4);
the Tailwind setup that imports `tokens.css` arrives with the admin dashboard (Phase 3). Until then the tokens and
logo are the whole design system, and they are complete and verified.
