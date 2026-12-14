# Sign in with Google / Apple

Both apps show **Continue with Google** and **Continue with Apple** under the mobile-number sign-in. Until the
server has the IDs below, tapping one says "Sign in with … is not set up yet. Please use your mobile number for now."
Nothing else is needed in the apps: they read what is set up from `GET /public/config`.

## How it works

1. The app opens Google's or Apple's own sign-in sheet and gets a signed **ID token**.
2. `POST /auth/social` checks the token's signature against Google's / Apple's published keys, its issuer, expiry and
   that it was issued for one of our client IDs. The app's word is never trusted.
3. A Google/Apple account already linked to a TractorMitra account signs straight in.
4. A new one gets `PHONE_REQUIRED`: the person confirms their mobile number once with the usual code (a new person also
   enters their name, filled in from Google/Apple). The account is linked then (`social_identities` table).

The mobile number stays every account's identity, because mechanics and customers call each other. One Google/Apple
account links to exactly one number, and a customer's Google account cannot open the mechanic app (or the reverse).

## Setting up Google (free)

1. In Google Cloud Console, create a project, then **APIs & Services > Credentials**:
   - an **OAuth client ID of type "Web application"**: this is the ID the server checks against.
   - an **Android** client for each app: package `app.tractorcare.customer_app` / `app.tractorcare.mechanic_app` and
     the SHA-1 of the signing key (`keytool -list -v -keystore <keystore>`; debug builds use `~/.android/debug.keystore`).
2. In `.env`: `GOOGLE_OAUTH_CLIENT_IDS=<web client id>` (first in the list; add an iOS client ID after a comma later).
3. Restart the API. The apps pick it up on their next start.

## Setting up Apple (needs an Apple Developer account, $99/year)

1. Certificates, Identifiers & Profiles: enable **Sign in with Apple** on the iOS App ID, and create a **Services ID**
   (e.g. `app.tractorcare.signin`) with Sign in with Apple enabled.
2. On the Services ID, add the domain of the public API and the return URLs
   `https://<api domain>/api/v1/auth/social/apple/callback/customer` and `…/callback/mechanic`
   (Android signs in through Apple's web page, which posts back there; Apple requires public HTTPS, so this cannot
   work against `localhost` or the emulator's `10.0.2.2`).
3. In `.env`: `APPLE_CLIENT_IDS=<Services ID>,<iOS bundle ID>`: the **Services ID first**.
4. Restart the API.

The IDs are public identifiers, not secrets. No private key is needed: the server only checks ID tokens.

## Tests

- `backend/src/modules/auth/social.service.spec.ts`: the signature, issuer, audience and expiry checks.
- `backend/test/auth-social.e2e-spec.ts`: linking, phone confirmation, one account per Google/Apple account, app check.
- Customer app widget tests: the buttons, the "not set up" message, the link carried through the code check.
