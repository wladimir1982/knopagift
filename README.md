# KnopaGift

[![CI](https://github.com/wladimir1982/knopagift/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/wladimir1982/knopagift/actions/workflows/ci.yml)

Handmade gifts, made by hand in Trzebinia, Poland — and the full-stack web shop that sells them.

KnopaGift is a family business: Anastasiia makes macramé angels, crocheted plush toys, sewn dolls, decorations and corporate gifts; this repository is the online shop for retail customers and companies, with an admin panel she runs from her phone.

> **Status:** planning and foundation (epic [E0](https://github.com/wladimir1982/knopagift/issues/1)). Nothing is deployed yet.

## The name

Knopa was the name of a puppy Anastasiia had already chosen and paid for — until the landlord said no pets. The puppy never came home; the name became the brand. Knopa and Persyk, the family's ginger cat from Odesa, are the shop's mascots.

## What it does

- **Storefront** in Polish, English and Ukrainian: catalog, product pages with 360° views, personalization (names on angels, colours, company logos), cart and checkout with BLIK, Przelewy24 and cards, InPost delivery.
- **B2B**: quantity price tiers, logo upload, quote requests with an automatic PDF.
- **Admin** in Ukrainian, built as a PWA for the phone: products, photos and videos straight from the camera, translations, orders.
- **Craft fairs**: plan fairs and deadlines, record sales at the stand from the phone, compare which fairs and products earn the most.
- **Demand signals**: "I want this" on archived or on-request items, so new production follows real interest.

## Planned architecture

```text
apps/
  web/      Next.js storefront (SSR, SEO, i18n)
  admin/    Vite + React admin PWA (TanStack Router + Query)
  api/      NestJS REST API with OpenAPI
packages/
  ui/          design system + Storybook
  contracts/   Zod schemas shared by API, admin and storefront
  api-client/  typed client generated from OpenAPI
  config/      shared TypeScript, ESLint, Prettier configs
docs/
  plan.md   project plan
  adr/      architecture decision records
```

TypeScript end to end, PostgreSQL, Cloudflare R2 for media, Docker, GitHub Actions. Every significant choice is recorded as an [ADR](docs/adr/README.md) before code is written.

## Getting started

Requires Node 24 (see `.nvmrc`), pnpm via Corepack (`corepack enable`) and Docker with the Compose plugin (`docker compose`, v2.1 or later) for the local database. On Windows that means Docker Desktop with the WSL 2 backend; on Linux, Docker Engine with the Compose plugin.

Videos and their integration tests also need [ffmpeg](https://ffmpeg.org/) in `PATH` (Windows: `winget install Gyan.FFmpeg`, then open a new terminal; Debian and Ubuntu: `apt install ffmpeg`; macOS: see [product media](docs/media.md#ffmpeg)). Without it everything else works, and the worker logs what is missing.

```bash
pnpm install
pnpm db:up      # PostgreSQL 18 on 127.0.0.1:5432, waits until it accepts connections
pnpm db:migrate # apply the database migrations
pnpm db:seed    # optional: fill the catalog with placeholder products
pnpm dev        # storefront :3000, admin :5173, API :4000 (Swagger UI at /docs) and the worker
```

Each app documents its environment variables in its own `.env.example`; the defaults work for local development without any `.env` file. The database settings for Docker Compose are in the root `.env.example`.

| Command                 | What it does                                        |
| ----------------------- | --------------------------------------------------- |
| `pnpm dev`              | Run every app and the worker, watch shared packages |
| `pnpm build`            | Build everything (Turborepo, cached)                |
| `pnpm lint`             | ESLint in every workspace and the repository root   |
| `pnpm typecheck`        | Type-check every workspace                          |
| `pnpm test`             | Run unit and smoke tests (Vitest)                   |
| `pnpm test:stories`     | Test every story of `packages/ui` in Chromium       |
| `pnpm storybook`        | Open the components in Storybook on port 6006       |
| `pnpm test:integration` | Tests with PostgreSQL (`pnpm db:up`) and ffmpeg     |
| `pnpm format`           | Format with Prettier (`format:check` only checks)   |
| `pnpm clean`            | Remove build output and caches only                 |

### Local database

`compose.yaml` runs PostgreSQL 18 ([ADR-0005](docs/adr/0005-data-model-and-orm.md)) for development only. Its data lives in the Docker volume `knopagift_postgres-data`, so it survives restarts and `pnpm db:down`.

| Command            | What it does                                                    |
| ------------------ | --------------------------------------------------------------- |
| `pnpm db:up`       | Start PostgreSQL in the background and wait until it is healthy |
| `pnpm db:down`     | Stop and remove the container; the data stays in the volume     |
| `pnpm db:logs`     | Follow the PostgreSQL logs (Ctrl+C to stop)                     |
| `pnpm db:migrate`  | Apply pending migrations and create the job queue's tables      |
| `pnpm db:generate` | Generate a migration from changes in `apps/api/src/db/schema/`  |
| `pnpm db:check`    | Check that the committed migrations are consistent              |
| `pnpm db:seed`     | Fill an empty catalog with placeholder data (never production)  |

The defaults (port `5432`, database, user and password `knopagift`) are local-only values, not secrets. To change them, copy `.env.example` to `.env` in the repository root and update `DATABASE_URL` in `apps/api/.env` to match. If another PostgreSQL already uses port 5432, set `POSTGRES_PORT`. The database, user and password are applied only when the volume is created, so after changing them, reset the database.

To reset the database to an empty state:

```bash
docker compose down -v   # WARNING: deletes all local database data, permanently
pnpm db:up
pnpm db:migrate
```

To replace only the catalog with fresh placeholders, run `pnpm db:seed -- --reset`. It empties the catalog tables, and refuses with `NODE_ENV=production` or when `DATABASE_URL` is not `localhost` or `127.0.0.1`.

Run `pnpm db:migrate` again after pulling changes that add migrations. The API checks the database at `GET /v1/public/health/ready`; `GET /v1/public/health` answers without it. How to change the schema: [CONTRIBUTING.md](CONTRIBUTING.md#database-schema-and-migrations).

### Admin sign-in locally

Admins sign in with passkeys only ([ADR-0006](docs/adr/0006-authentication.md)); there is no sign-up. An admin is created on the command line, which prints a one-time enrolment link, valid 24 hours:

```bash
pnpm --filter api build   # the commands run from apps/api/dist
pnpm --filter api admin:create --email you@example.com --name "Your name"
pnpm --filter api admin:enrol --email you@example.com   # a new link; the previous one stops working
```

The link is a credential: share it only with the admin it is for. Opening it registers a passkey on that device and signs the admin in. Another admin can always issue a new link, which is how a lost device is recovered.

On a new device an admin can also ask for a 6-digit code by e-mail ("Новий пристрій?" on the sign-in page, `POST /v1/admin/auth/device-code`, valid 10 minutes, 5 attempts). The code only lets her register a passkey on that device; she is signed in once the passkey is saved. If the passkey prompt is cancelled, the admin app asks for new options with the same ticket (`POST /v1/admin/auth/device-code/options`, at most 5 times within the ticket's 10 minutes). After 15 wrong guesses within 24 hours, across all codes, no new code is e-mailed for 24 hours and she gets one warning; an enrolment link from the CLI still works. Every new passkey and every code used sends her a notification e-mail. There is no e-mail provider yet (it comes after #20): locally every e-mail, the code included, is printed to the API log under `Mail`; in production nothing is sent and no e-mail content is logged (only that a message was dropped), so codes do not work there until the provider is added.

The session cookie `__Host-kg_admin` has the same flags everywhere (`Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`, no `Domain`); local development never weakens them. It works on plain HTTP locally because browsers treat `http://localhost` as a secure origin:

- Use `localhost`, not `127.0.0.1`, for both the admin app and the API. Passkeys belong to the relying party id `localhost` (`ADMIN_RP_ID`), and `localhost:5173` and `localhost:4000` are the same site, so the `SameSite=Strict` cookie is sent.
- Chrome, Edge and Firefox accept `Secure` cookies from `http://localhost`; Safari may not, so develop sign-in in one of them.
- The admin app sends API requests with `credentials: "include"` (configured in `apps/admin/src/api.ts`), because the API is another origin (`:4000`); without it the browser neither stores nor sends the cookie.
- Every state-changing `/v1/admin` request must carry an `Origin` listed in `ADMIN_ORIGIN`; the browser sends it, a hand-written `curl` must add it.

Passkeys, sign-out and "sign out on all devices" are managed at `/settings/security`. Every admin page lives in `apps/admin/src/routes/_authenticated/`, whose guard sends an admin without a session to sign-in and back; the API checks every request itself.

To try sign-in on an Android phone, connect it over USB with USB debugging on and forward both ports. The phone then opens `http://localhost:5173`, which browsers treat as secure, so no HTTPS and no tunnel is needed:

```bash
pnpm --filter api dev
pnpm --filter admin dev --host 127.0.0.1   # adb connects over IPv4; by default Vite may listen on ::1 only
adb reverse tcp:5173 tcp:5173              # with two phones: adb -s <serial> reverse …
adb reverse tcp:4000 tcp:4000
```

An iPhone has no such forwarding and needs an HTTPS deployment.

In production, `NODE_ENV=production` must be set (without it the API keeps its local defaults and serves Swagger UI), `ADMIN_ORIGIN` must be HTTPS, `ADMIN_RP_ID` the shared registrable domain (`knopagift.com`), `ADMIN_CODE_SECRET` a random value of at least 32 bytes (`openssl rand -base64 32`), `MEDIA_STORAGE=s3` with its settings ([media storage](docs/media-storage.md)), and `TRUST_PROXY` set when the API runs behind a reverse proxy (`apps/api/.env.example`). The admin CLI reads the same configuration, so it needs all of these too, the media settings included.

The background worker (`node dist/worker.js`) is a separate process that needs only `NODE_ENV`, `DATABASE_URL`, the media settings and, optionally, `WORKER_*` ([background jobs](docs/background-jobs.md)).

## Documentation

- [Project plan](docs/plan.md)
- [Design tokens, components, themes and fonts](docs/design-tokens.md)
- [Media storage](docs/media-storage.md)
- [Background jobs](docs/background-jobs.md)
- [Architecture decision records](docs/adr/README.md)
- [Contributing: workflow, branches, commits, Definition of Done](CONTRIBUTING.md)

## License

Source is public for review and portfolio purposes; all rights reserved. See [LICENSE](LICENSE).
