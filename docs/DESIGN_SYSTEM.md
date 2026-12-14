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

## Brand values (owner's brief, 2026-12-11)

Marked `origin: brief` in `tokens.json`; everything marked `origin: derived` (hover/pressed shades, borders, the
status colours) was chosen to sit with them and is free to change.

| Token | Value | Use |
|---|---|---|
| `primary` | `#174B32` | forest green: primary buttons, links, focus, active states |
| `secondary` | `#236B45` | supporting green: dark panels (help header, hero cards) |
| `brand` | `#C21F2D` | tractor red, used sparingly: the one key action on a screen, selected navigation, badges |
| `background` | `#F7F8F4` | app and page background (warm off-white) |
| `surface` | `#FFFFFF` | cards, sheets, inputs, with a subtle `border` (`#E3E6DF`) |
| `text` | `#1D2320` | charcoal body and heading text |

## Shapes, states and motion

- **Radius scale:** `sm` 4 (checkboxes, small tags), `md` 8 (buttons, inputs, chips, menus, the navigation indicator),
  `lg` 12 (cards, panels), `xl` 16 (dialogs, bottom sheets). Nothing is pill-shaped except true circles (avatars,
  dots, count badges, progress bars).
- **Buttons:** 52 dp tall in the apps, 40 px (32 px `small`) on the dashboard. Every filled button has a pressed shade,
  a grey disabled look (never just faded), and a loading state that keeps the button's colour and shows a spinner
  (`BusyButton` in Flutter, `<Button loading>` on the dashboard). Use `brandButtonStyle` / `variant="brand"` for the
  single next step, `dangerButtonStyle` / `variant="danger"` for destructive actions, and the default green otherwise.
- **Status chips / badges:** a small rounded rectangle with a dot (apps) or tinted text (dashboard), always with a label.
- **States:** loading uses skeletons (`AsyncView`, `PageSkeleton`); empty and error states show an icon in a tinted circle
  with a sentence and, where possible, an action (`EmptyView`, `ErrorView`, `<Empty>`, `<ErrorBox>`).
- **Tables (dashboard):** a table from 768 px up; below that every row becomes a card of label/value pairs, so phones
  and narrow tablets never scroll sideways. Filters go full width on phones.
- **Motion:** short fades and slides (page transitions, dialog pop, skeleton pulse), all switched off when the system
  asks for reduced motion. Nothing bounces or glows.

## Accessibility is enforced, not hoped for

`npm run tokens:check` computes the WCAG contrast of every text-on-background pair the apps render and fails the build
below 4.5:1 (AA body text), and checks graphics such as the yellow live marker against 3:1 (WCAG 1.4.11).

- Touch targets are at least `size.minTouchTarget` (48 dp): users may be outdoors, in gloves, on small phones.
- Never convey state by colour alone: pair a status colour with a label or icon.
- Body text is 16 px (`base`); nothing below `xs` (12 px).

## Rules for application code

1. **No literal colours, sizes or radii in app code.** Use `TcColors.primary` / `TcRadius.md` (Flutter) or `bg-primary` /
   `rounded-md` (Tailwind); both come from the same tokens. Component looks live in one place: `buildTractorTheme()`
   (`packages/tractor_core/lib/src/theme/theme.dart`) and `apps/admin_dashboard/components/ui.tsx`.
2. **The product name is data.** Show `brand.name` from platform settings (seeded as `TractorMitra`, flagged
   provisional); do not type it into a screen. The only literals are fallbacks for when settings cannot be read and the
   Android app labels; they are listed in `docs/PLACEHOLDERS.md`.
3. **Typeface:** Inter, bundled in `tractor_core` (SIL Open Font Licence) and used by the dashboard.
4. **Icons, not emoji or text glyphs:** Material rounded icons in the apps, `components/icons.tsx` on the dashboard.

## Replacing the branding later

| To change | Do this |
|---|---|
| Product name | edit the `brand.name` setting in the admin dashboard; for fresh databases also `database/seeds/reference-data.ts`; the Android labels in both `AndroidManifest.xml`; replace the two SVGs (the name is drawn in them) |
| Logo | replace `brand/wordmark.svg` and `brand/monogram.svg` (keep the file names) |
| Colours | edit `tokens.json`, run `npm run tokens:build`, then `npm run tokens:check` |

The temporary logo is plain text (`Tractor` in charcoal, `Mitra` in forest green) with a fixed `textLength` so it keeps
its width if the viewer substitutes a font. It is deliberately not an illustration, so nobody mistakes it for final art.
