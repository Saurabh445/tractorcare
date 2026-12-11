# Admin dashboard (Next.js 16 + Tailwind 4)

The operations team's web interface. First version: overview and charts, bookings (assign, re-dispatch, cancel), mechanics
(approve, reject, suspend), customers, catalogue and pricing, invoices, payments, settlements, team and roles, settings,
audit log. It uses the design tokens from `packages/design_system/generated/tokens.css`.

```powershell
npm run build -w apps/admin_dashboard
npm run start:admin          # http://127.0.0.1:3000   (the backend must be on :3001)
npm run dev:admin            # development server with reload
npm run verify:admin         # typecheck + lint (oxlint, type-aware) + production build
```

How it is wired (details in `docs/APPS_AND_INTEGRATION.md`): the browser never sees a token. `app/api/auth/*` signs in and
sets httpOnly cookies; `app/api/bff/[...path]` forwards calls to the backend with the bearer token, refreshes once on 401
and checks the `Origin` header on changes; `proxy.ts` redirects signed-out visitors to `/login`. The menu hides what the
admin has no permission for; the backend still checks every request.

There are no automated dashboard tests yet. It was verified with throwaway browser scripts against the real backend.
