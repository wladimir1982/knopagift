# 0006. Authentication: server-side sessions, passkeys for admins, e-mail codes for customers

- **Status:** Accepted
- **Date:** 2026-12-11
- **Deciders:** @wladimir1982, Claude
- **Issue:** #48

## Context

ADR-0004 fixed the boundaries: three API surfaces, and admin and customer sessions are fully separate (different tables, cookies and guards), so a customer account can never reach `/v1/admin/*`. Customers are passwordless and guest checkout always remains available. This ADR decides how both sign in and how sessions work. The admin part is built first (E2); customer accounts follow in E4/E5 under the same rules.

What matters for KnopaGift:

- **Admins:** two people (Anastasiia and Volodymyr). Anastasiia works mostly from her phone (ADR-0003); she also uses a computer or a tablet, sometimes someone else's computer at a fair. An admin account can change prices and products, so it must resist phishing.
- **Customers:** retail and company buyers who order a few times a year. They should never have to invent or remember a password.
- **Contract:** every endpoint, sign-in included, is described by Zod schemas and OpenAPI and reached through the generated client (ADR-0004).
- **Dependencies:** authentication is the security core; a large dependency there is a long-term risk for one maintainer.

The state of the libraries in December 2026:

- **Better Auth 1.7** is the de facto TypeScript auth library: passkeys, e-mail codes, magic links, rate limits; its Drizzle adapter supports Drizzle 1.0 RC. The NestJS integration is maintained by the community and requires turning off Nest's body parser globally. It serves its own HTTP routes and has one user model.
- **Lucia** is deprecated; its author's guidance on sessions (The Copenhagen Book) and small crypto packages remain.
- **SimpleWebAuthn 14** is the maintained standard library for passkeys (WebAuthn) on the server and in the browser.

## Options

### Option A — Better Auth

- **Pros:** complete and maintained; little code of our own; passkey, e-mail code and rate-limit plugins.
- **Cons:** its routes live outside our Zod/OpenAPI contract and generated client; one user model, so the admin/customer boundary becomes a role instead of separate tables (against ADR-0004); community NestJS integration that disables the global body parser; a large dependency in the security core.

### Option B — Own server-side sessions + SimpleWebAuthn passkeys + one-time e-mail codes

- **Pros:** fits ADR-0004 exactly (endpoints under `/v1/admin/auth/*` and `/v1/account/auth/*` with Zod contracts, separate tables); small, well-understood code on vetted primitives; instant revocation; high portfolio value.
- **Cons:** we own security-sensitive code, so it must follow established guidance (The Copenhagen Book, OWASP cheat sheets) and be tested thoroughly; more work (about three tasks).

### Option C — Passport + JWT

- **Pros:** classic NestJS pattern.
- **Cons:** JWTs cannot be revoked before they expire; tokens in browser storage are exposed to XSS; refresh-token rotation adds the session table we wanted to avoid anyway. Solves a problem we do not have (stateless scale).

### Option D — Hosted identity (Clerk, Auth0)

- **Pros:** least code; strong security features.
- **Cons:** user data in a third-party service (an extra GDPR processor); cost grows with customers; one user pool, which conflicts with separate admin and customer tables; its own SDKs and routes outside our contract.

## Criteria

| Criterion                                        | Weight | A: Better Auth | B: Own sessions + passkeys + codes | C: Passport + JWT | D: Hosted |
| ------------------------------------------------ | ------ | -------------- | ---------------------------------- | ----------------- | --------- |
| Fit with ADR-0004 (contract, separate tables)    | high   | no             | yes                                | yes               | no        |
| Security by default (phishing, revocation, CSRF) | high   | high           | high, with guidance and tests      | weak revocation   | high      |
| Dependency weight in the security core           | medium | large          | small, vetted primitives           | small             | external  |
| Amount of code                                   | medium | small          | medium                             | medium            | small     |
| Phone-first admin UX                             | medium | good           | good                               | password-based    | good      |
| Portfolio value                                  | medium | medium         | high                               | low               | low       |

## Decision

We choose **Option B: our own server-side sessions, passkeys for admins (SimpleWebAuthn), and one-time e-mail codes for customers.** No passwords anywhere, no JWTs. We do not write cryptography: tokens come from Node's cryptographically secure generator, passkeys are verified by SimpleWebAuthn, and the session design follows The Copenhagen Book and the OWASP Session Management and Authentication cheat sheets.

### Sessions (admins and customers)

1. **Separate tables per audience:** `admins`, `admin_passkeys`, `admin_sessions`; later `customers`, `customer_passkeys`, `customer_sessions`. Separate cookies and guards (ADR-0004).
2. **Token:** at least 128 bits from a cryptographically secure random generator, sent only in a cookie; the database stores its SHA-256 hash, never the token. A stolen database dump cannot be used to sign in.
3. **Cookies** are set by the API: `__Host-kg_admin` and `__Host-kg_account`; `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`, no `Domain`. JavaScript in the page can never read them.
4. **Lifetime:** 30 days, sliding: a session used in its second half is extended to 30 days again. Sign-out deletes the session at once; "sign out on all devices" deletes all of them. A new session is created on every sign-in (no session fixation).
5. **CSRF:** `SameSite=Strict`, plus a check that every state-changing request (anything but `GET`, `HEAD`, `OPTIONS`) carries an `Origin` header from the allowlist; request bodies are JSON only.
6. **Rate limits** on every sign-in, code and passkey endpoint, per IP and per account, and on outgoing e-mails.

### Admins: passkeys

1. **Sign-in is passkey only.** A passkey is confirmed the way the device is unlocked: fingerprint, face, or the device PIN or password when biometrics are missing or fail (WebAuthn user verification is required, biometrics are not).
2. **Where passkeys work:**
   - phone, and the admin's own computer or tablet: passkeys sync through iCloud Keychain or Google Password Manager; on Windows, Windows Hello stores them;
   - someone else's computer (for example at a fair): the browser shows a QR code, the admin confirms on her phone, nothing is stored on that computer (needs Bluetooth on the computer, which proves the phone is nearby and blocks phishing);
   - several passkeys per admin (phone, computer, optionally a hardware key as a spare), listed in the admin settings, each removable.
3. **New device or recovery:** a one-time code sent to the admin's e-mail allows **registering a new passkey on that device**, not signing in without one. Every new passkey and every recovery code triggers a notification e-mail.
4. **No self-registration.** Admin accounts are created by a CLI command in `apps/api`, which also issues a one-time enrolment link (valid 24 hours). If an admin loses both her passkeys and her e-mail, the other admin issues a new enrolment link: two admins back each other up.
5. **Sensitive actions** (adding or removing a passkey, managing admins, irreversible deletes) require a passkey confirmation within the last 10 minutes, even inside a valid session.
6. All admins have the same rights for now; roles come only when a real need appears.

### Customers: e-mail codes (E4/E5)

1. **Sign-in with a one-time 6-digit code** sent by e-mail, not a magic link: a link often opens in an e-mail app's built-in browser or on another device, so the session lands in the wrong place; a code works across devices.
2. Codes are single-use, valid 10 minutes, at most 5 attempts, stored as hashes.
3. An optional passkey can be added after the first sign-in.
4. **Guest checkout stays.** The order status page for guests uses an unguessable per-order link (a capability URL), not a session.
5. Where the storefront reads the customer session (browser calls to the API, or Next.js server-side rendering with a forwarded cookie) is decided with E4, within these rules.

### Personal data

Erasing a customer deletes sessions and passkeys and anonymises personal fields (name, e-mail, addresses); orders stay with an anonymised customer, because accounting needs them (ADR-0005). How long order records must be kept is a question for the accountant.

### Hosting constraint

The admin app, the storefront and the API live on **subdomains of one registrable domain** (for example `admin.knopagift.com`, `knopagift.com`, `api.knopagift.com`). Only then are `SameSite=Strict` cookies sent and not blocked as third-party cookies by Safari and Chrome. This is a requirement for ADR-0008. Locally, sign-in codes and enrolment links are printed to the API log instead of being e-mailed.

### Out of scope

- Sign-in with Google, Apple or Facebook: not planned; can be added later as another way to prove an e-mail.
- The transactional e-mail provider (the plan says Resend) and its domain setup: with the first task that sends e-mail, after #20.

## Consequences

- **Positive:**
  - No passwords: nothing to forget, reuse or phish; admin sign-in is phishing-resistant by design.
  - Sessions can be revoked instantly; a stolen database does not contain usable tokens.
  - Sign-in endpoints follow the same Zod/OpenAPI contract as everything else, and admin and customer data stay in separate tables.
  - Anastasiia signs in with her finger or face on any of her devices, and with a QR code on others.
- **Negative / accepted trade-offs:**
  - Security-sensitive code is ours: it needs careful review, thorough tests (including expired, replayed and tampered tokens) and the `code-reviewer` agent on every change.
  - Admin recovery depends on e-mail and on the second admin.
  - Admin, storefront and API must share one registrable domain.
- **Follow-ups:**
  - E2 tasks: admin auth API (tables, sessions, passkeys, e-mail codes, CLI enrolment, rate limits, Origin check); admin sign-in and passkey management screens.
  - E4: customer accounts with e-mail codes; guest order links.
  - #20 domains before the first deploy; ADR-0008 must keep admin, storefront and API on one registrable domain.

## Notes

- **2026-12-11 (#50):** refinements for the admin auth API, agreed before implementation; the decision above is unchanged.
  - **Rate limits:** `@nestjs/throttler` with its in-memory store, because there is one API instance. Several instances (ADR-0008) need shared storage first.
  - **Challenges** are stored in `admin_webauthn_challenges`, single-use, valid 5 minutes, and bound to their purpose (registration, authentication, step-up) and, where known, to the admin: a challenge from one ceremony never verifies another.
  - **Step-up:** `/v1/admin/auth/step-up/options` and `/verify` record a passkey confirmation on the session; sensitive actions require one within the last 10 minutes. Signing in counts as a confirmation.
  - **Passkeys:** user verification and resident keys (discoverable credentials) are both **required**: sign-in has no e-mail field, so a non-discoverable credential would be unusable. Signature counter: 0 is accepted (synced passkeys), a non-zero counter that does not increase is rejected (cloned authenticator).
  - **Enrolment link:** `${ADMIN_ORIGIN}/enrol#token=…`; the token is in the fragment, so it never reaches server logs or `Referer`. A new link for the same admin revokes the previous one. A successful enrolment signs the admin in.
  - **Guard and Origin check:** the admin guard decides by the matched route, not the raw URL; a test enumerates every `/v1/admin/*` route and fails if one is unprotected and not on an explicit allowlist. The `Origin` check applies to `/v1/admin/*` only (webhooks carry no `Origin`; `/v1/account/*` gets its own allowlist in E4).
  - **Client IP behind a proxy:** `TRUST_PROXY` is off by default and accepts only a hop count or proxy addresses, never `true`: with `true` anyone could spoof `X-Forwarded-For` and bypass the per-IP rate limit.
  - **Errors and logs:** every sign-in failure returns one generic error, details go to the log. Security events (sign-in, failed sign-in, passkey added or removed, sign-out everywhere) are logged without tokens or challenges.
- **2026-12-18 (#51):** refinements for admin device enrolment by e-mail code, agreed before implementation; the decision above is unchanged. The "recovery code" of the decision is this e-mail code.
  - **Flow:** `POST /v1/admin/auth/device-code` takes an e-mail and always answers `202` with no body, whether or not the admin exists; the e-mail is sent without the response waiting for it, so the response time does not reveal the account either. `POST /device-code/verify` takes the e-mail and the 6-digit code and returns WebAuthn registration options plus a one-time **ticket** (`<id>.<secret>`, valid 10 minutes); `POST /device-code/enrol` takes the ticket, the new passkey and its label, saves the passkey and only then creates a session. A code or a ticket alone never yields a session. Admins without any passkey may use a code too (recovery), since it proves the same thing as an enrolment link: control of the e-mail.
  - **Table** `admin_device_codes`, separate from `admin_enrolment_tokens`, so a code never revokes a pending link from the CLI. An admin has at most one live code: a new code deletes the previous one. Registration challenges are bound to exactly one of a session, an enrolment token or a device code.
  - **Codes:** 6 digits from the CSPRNG, single-use, valid 10 minutes, at most 5 attempts, counted atomically (`UPDATE … SET attempts = attempts + 1 … WHERE attempts < 5 RETURNING`, then the comparison), so concurrent guesses never get more than 5 comparisons.
  - **Stored as HMAC-SHA-256** with the server secret `ADMIN_CODE_SECRET`, not as plain SHA-256: a million possible codes are brute-forced from a database dump in seconds, and a code lets its holder register a passkey. Required in production, at least 32 bytes, and the API refuses to start in production with the development value. Rotating it only invalidates the live codes (10 minutes).
  - **Mail port:** `MailSender` in `apps/api`; until the provider (after #20) the implementation writes each message to the API log. Admin e-mails are short, plain and in Ukrainian, from `apps/api/src/i18n/uk.json`; times are shown in `Europe/Warsaw`. Every mail failure is caught and logged; a fire-and-forget send never leaves an unhandled rejection.
  - **Rate limits:** the code endpoints are limited per IP and per e-mail address (the throttler), the ticket per ticket. Outgoing mail: at most 3 codes per address per 15 minutes and 30 mails per hour overall, in memory like the throttler; only mails actually sent count, so unknown addresses never consume the overall limit. Accepted trade-off: anyone who knows an admin's address can use up her 3 codes on purpose, and with several admin addresses the overall 30 for everyone; passkey sign-in on her enrolled devices is unaffected.
  - **Timing:** `/device-code/verify` counts the attempt in one statement keyed by the e-mail and, when it is refused or the code is wrong, always runs the same follow-up query, so an unknown address costs the same work as a known one. Background failures are logged by task name and error class and code only: an error's message can carry query parameters (an e-mail address) or a mail body (a code).
  - **"Sign out on all devices"** also deletes the admin's live code and ticket: it is the remedy the "code used" e-mail recommends.
  - **Lockout across codes:** the 5 attempts are per code, so without more a patient attacker could guess about 1,440 times a day; counting only codes whose attempts ran out is not enough either, because 4 wrong guesses and then a new code (or letting the code expire) never exhaust one. So **every wrong guess** is recorded in `admin_device_code_failures`, whatever later happens to its code; at the 15th within 24 hours (as many as 3 exhausted codes), new codes for that admin are blocked for 24 hours (`admins.device_codes_locked_until`, in the database, so a restart does not reset it), the live code is deleted, and one warning e-mail is sent per lockout, never per attempt. Guesses still in flight when a lockout starts are not recorded during it, so they cannot shorten the next one. A mistyped code or two never locks the admin out. While blocked, `/device-code` still answers `202` and sends nothing, so the lockout is not visible from outside; issuing a code re-checks the lockout under the admin row lock. Wrong guesses are recorded in the background, so recording them does not slow the answer for real admins only. Enrolment links from the CLI are never blocked by it: the other admin can always recover the account.
  - **New options for a ticket:** `POST /device-code/options { ticket }` issues a fresh registration challenge, for example after the admin cancelled the passkey prompt. The ticket stays valid 10 minutes from its issue (options never extend it); each new challenge replaces the previous one; at most 5 options calls per ticket, plus the per-IP rate limit. The ticket is consumed only by a successful enrolment.
  - **Notifications:** an e-mail for every new passkey (enrolment link, device code, or added from a session) and for every device code used, with the time, the passkey label and a short browser summary, and a hint to remove the passkey if it was not her. The label is chosen by whoever enrols, so it is quoted, and passkey labels may not contain control characters, line separators or bidirectional overrides.
