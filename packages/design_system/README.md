# Design system

Single source of truth for the look of the customer app, the mechanic app and the admin dashboard.

| File | What |
|---|---|
| `tokens.json` | colours, type, spacing, radii (edit here) |
| `generated/tokens.css` | Tailwind 4 `@theme` (generated; admin dashboard) |
| `generated/tractorcare_tokens.dart` | `TcColors`, `TcSpace`, ... (generated; Flutter apps) |
| `brand/wordmark.svg`, `brand/monogram.svg` | **temporary** text-based logo |
| `scripts/build-tokens.mjs` | generator and WCAG contrast check |

```powershell
npm run tokens:build     # regenerate after editing tokens.json
npm run tokens:check     # verify the generated files are current and every text pair has >= 4.5:1 contrast
```

Full guide, including how to replace the branding: `docs/DESIGN_SYSTEM.md`.
