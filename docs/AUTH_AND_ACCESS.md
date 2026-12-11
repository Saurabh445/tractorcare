# Sign-in, roles and access

Built in Phase 3A (backend). Code: `backend/src/modules/{auth,users,audit,platform-settings}/`. Everything here is
covered by the unit and end-to-end tests; the list of endpoints is generated into `packages/api_contracts/openapi.json`.

## Who signs in, and how

| Person | App | Proves identity with | Account is created by |
|---|---|---|---|
| Customer | customer app | one-time code sent to a phone | the person, at first sign-in (`/auth/register`) |
| Mechanic | mechanic app | one-time code sent to a phone | the person, at first sign-in; starts `PENDING` approval |
| Admin | admin dashboard | email + password | a Super Admin (`POST /admin/admins`) |
| Super Admin | admin dashboard | email + password | the environment, once, at first start (`SUPER_ADMIN_*` in `.env`) |

One phone number belongs to exactly one role. Phone numbers must be in international format (`+<country code><number>`);
no country is assumed (the pilot geography is still open, Q9).

## Flows

**Phone sign-in and sign-up (one flow).**

1. `POST /auth/otp/request {phone}` → `202`. The answer is the same whether or not the number has an account.
2. `POST /auth/otp/verify {phone, code, app}` →
   - account exists → `{status: "AUTHENTICATED", tokens, user}`
   - no account → `{status: "REGISTRATION_REQUIRED", registrationToken}` (valid 10 minutes; no account is created yet)
3. `POST /auth/register {registrationToken, fullName, acceptTerms: true}` → `201 {tokens, user}`. Creates the user, the
   customer or mechanic profile and two consent rows (Terms, Privacy) at the versions in the `legal.*` settings.

**Admin sign-in.** `POST /auth/admin/login {email, password}` → `{tokens, user}`. `user.permissions` lists what this admin
may do; the dashboard hides what they cannot use, but the server enforces it regardless.

**Staying signed in.** The access token lives 15 minutes. `POST /auth/refresh {refreshToken}` returns a new access token
**and a new refresh token**; the old refresh token stops working at once. `POST /auth/logout` ends this device,
`POST /auth/logout-all` every device. `GET /auth/me` returns the signed-in account.

**Dev mode.** With `AUTH_MODE=dev` the one-time code is the fixed `DEV_OTP_CODE` and nothing is sent. The server refuses
to start with `AUTH_MODE=dev` when `NODE_ENV=production`. Every response that can only happen in dev mode carries
`devMode: true` and a `devNotice` which the apps must show. With `AUTH_MODE=sms` there is no vendor yet, so asking for a
code returns `503 SMS_PROVIDER_NOT_CONFIGURED` (admin sign-in still works). The vendor plugs in behind `SmsProvider`.

## What the server checks on every request

The access token only says "this session was issued". The database decides the rest, **every time**:

1. the session exists, is not revoked and has not expired;
2. the account is not deleted and not `SUSPENDED` (`403 ACCOUNT_SUSPENDED`);
3. the account's *current* role and *current* permissions.

So suspending an account, removing a role or changing a role's permissions takes effect on the next request, with the
token the person already holds (tested for each case).

**The guard fails closed.** Every route must declare who may call it. A route with no declaration is refused with
`403 ENDPOINT_NOT_CLASSIFIED` (and logged), even for a Super Admin, so a forgotten decorator can never open an endpoint.

| Decorator | Meaning |
|---|---|
| `@Public()` | no sign-in needed (sign-in endpoints, `/public/config`, health probes) |
| `@Authenticated()` | any signed-in role; the service must still check ownership (a customer sees only their rows) |
| `@Roles(UserRole.X, ...)` | signed in with one of these roles |
| `@RequirePermissions('a.b', ...)` | an admin who holds **all** listed permissions; Super Admin holds every permission |

### Adding a permission, a protected route, or a setting

- **Permission:** add it to `PERMISSION_DEFINITIONS` in `modules/users/permissions.ts` (key, group, description). Only
  list permissions that something enforces. Then use `@RequirePermissions('key')` on the route and add the route to the
  matrix in `test/access-control.e2e-spec.ts`: the test refuses to be satisfied until the negative cases hold.
- **Setting:** the value lives in `platform_settings` (seed it in `database/seeds/reference-data.ts`, flagged provisional
  if it stands in for a business decision); add its type and limits to `modules/platform-settings/settings.registry.ts`.
  A setting missing from the registry is shown read-only and cannot be edited through the API.

## Roles and admin accounts

Only a Super Admin manages these (`/admin/roles`, `/admin/admins`, `/admin/permissions`).

- An admin's powers are the union of the permissions of their roles. Roles are created by the Super Admin; none are seeded.
- Admins are never deleted, only suspended (so the audit trail keeps pointing at a real account). Suspending signs the
  admin out of every device immediately.
- Super Admin accounts are out of reach of the API (`403 CANNOT_MODIFY_SUPER_ADMIN`), so nobody can lock the owner out.
  The API cannot create another Super Admin.
- The first Super Admin is created at first start from `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD`, only while none
  exists; the environment can never reset a password later. Remove the password from `.env` afterwards.

## How the clients hold a session

- **Customer and mechanic apps:** access token (15 minutes) and rotating refresh token in the platform keystore. A 401
  triggers one shared refresh; if that fails the app returns to the login screen. Signing in with a phone number whose role
  does not match the app (`app: customer | mechanic`) is refused and any stored tokens are dropped.
- **Admin dashboard:** the browser holds no token. The dashboard's own server stores both tokens in httpOnly, SameSite=Lax
  cookies (`tc_at`, `tc_rt`) and proxies API calls (`/api/bff/*`), refreshing on 401. Changing requests must carry a
  same-origin `Origin` header. The proxy also redirects signed-out visitors to `/login`.
- **Where the rules live:** the backend decides everything. The menu hiding items the admin cannot use, and the apps
  hiding buttons, are conveniences only.

## Security parameters

Engineering defaults, not business policy, so they are constants (`auth.constants.ts`) rather than admin settings.

| Parameter | Value |
|---|---|
| Access token lifetime | 15 minutes (HS256, audience-separated from registration tokens) |
| Refresh token | 256 random bits, opaque, stored only as an HMAC-SHA-256 hash; sliding 30-day lifetime; rotated on every use |
| One-time code | 6 digits; valid 5 minutes; stored only as a keyed hash; works once; a new code invalidates the previous one |
| Wrong guesses per code | 5 (counted atomically before comparing, so parallel guesses cannot exceed it) |
| Code requests | 30 s between requests, 5 per phone per hour |
| Registration token | valid 10 minutes |
| Passwords | scrypt (N=2^15, r=8, p=1, per-hash salt); 12 to 128 characters; checked in constant time; an unknown email still costs one hash |
| Rate limit, whole API | 120 requests per minute per IP |
| Rate limit, login / code / register | 10 attempts per minute per IP **per account** |

Refusals use `429` with `retryAfterSeconds` and a standard `Retry-After` header.

## Audit

Every change an admin makes (settings, roles, admin accounts, sign-in, password changes) writes an `audit_logs` row **in
the same transaction as the change**, so neither can exist without the other (tested by making the audit write fail).
Rows hold before/after snapshots built field by field: never a whole user row, never a password or hash. The table is
append-only at the database level. `GET /admin/audit-logs` (permission `audit.read`) filters by actor, entity, action and
time and pages newest-first with a stable cursor.

## Known limits and open items

| Item | Detail | Plan |
|---|---|---|
| Refresh rotation is in place | The session row keeps one hash, so a *stolen and replayed* old token is indistinguishable from an unknown one (no theft detection), and a client that loses the response of a refresh call must sign in again | Mobile clients must serialise refresh calls (Phase 4/5). Add reuse detection if the risk warrants a schema change |
| Rate limiter is in memory | Counters are per backend instance and reset on restart. An attacker who knows an admin's email can slow that admin's sign-in for a minute | Move to a shared store before running more than one instance |
| No forced password change | An admin created by a Super Admin keeps the initial password until they use `/auth/change-password`; the schema has no "must change" flag | Revisit with the admin dashboard UX |
| No self-service password reset | No email provider exists | Super Admin resets an admin's password; a mail provider is a later decision |
| Admins have no display name | Admins are identified by email in lists and the audit log | Add a column if the dashboard needs it |
| Customer and mechanic suspension | The access guard already honours it; the endpoints to suspend them arrive with 3B (customers, mechanics) | 3B |
| `otp_purpose` has an unused `REGISTRATION` value | Sign-in and sign-up are one flow, so every challenge is `LOGIN` | Harmless; remove with a later migration if it stays unused |
| Test database accumulates accounts | Audit rows cannot be deleted, so the users they reference stay | By design; tests use unique identifiers and read only their own rows |
| `npm audit` reports 5 findings | In the Prisma CLI (`effect`) and Nest CLI (`minimatch`): build-time tools, not shipped. The suggested `--force` fix would downgrade Prisma to 6.x, so it was not applied | Re-check when Prisma 7.x / Nest CLI update |
