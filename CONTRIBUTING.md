# Contributing

How work moves from an idea to `main`. The process is small on purpose: one owner, one reviewer, every change traceable.

## Language

- Everything in the repository is in **English**: code, comments, commit messages, issues, pull requests, docs.
- Product content is translated (PL, EN, UK); the admin UI is in Ukrainian. Those strings live in translation files, not in code.

## Roles

| Who                    | Role                                                                             |
| ---------------------- | -------------------------------------------------------------------------------- |
| @wladimir1982          | Product owner and reviewer. Approves opening every pull request and every merge. |
| Claude (cloud session) | Architect and reviewer: plan, ADRs, issues, PR reviews, design prototypes.       |
| Claude Code (IntelliJ) | Implementation in branches; runs the apps and tests locally.                     |

Shared memory lives in the repository, not in chats: [`docs/plan.md`](docs/plan.md), [`docs/adr/`](docs/adr/README.md) and `CLAUDE.md`.

## Local development

Setup and commands are in the [README](README.md#getting-started). The local PostgreSQL runs in Docker Compose, so Docker is required: on Windows, Docker Desktop with the WSL 2 backend; on Linux, Docker Engine with the Compose plugin.

- `pnpm db:up` starts the database and waits until it accepts connections; `pnpm db:down` stops it and keeps the data; `pnpm db:logs` follows the logs.
- Reset: `docker compose down -v`, then `pnpm db:up`. **This permanently deletes all local database data.** It is deliberately not a `pnpm` script.
- Tests that touch the database run against this real PostgreSQL, never a mock (ADR-0005). They are `*.integration.test.ts` files, run by `pnpm test:integration`, each in its own temporary database; `pnpm test` never needs a database.

### Check on a phone

`pnpm phone` lets Chrome on an Android phone open the apps running on your computer, over USB. It needs `adb` from Android SDK Platform-Tools on the PATH (Windows: `winget install Google.PlatformTools`).

1. On the phone, once: tap the build number in the system settings seven times, then turn on **USB debugging** in the developer options.
2. Connect the phone with a USB data cable, unlock it and confirm "Allow USB debugging?".
3. Run `pnpm dev`, and `pnpm phone` in a second terminal. It warns about every app that does not answer yet.
4. On the phone, open `http://localhost:5173` (admin) or `http://localhost:3000` (storefront). Use `localhost`, not `127.0.0.1`: passkeys work only there.
5. To sign in to the admin for the first time, choose "Новий пристрій?", enter your admin e-mail and then the code that the API prints to its log under `Mail`. The admin must exist already ([create one](README.md#admin-sign-in-locally)).

The forwards disappear when the phone is disconnected, so run `pnpm phone` again after reconnecting it. `pnpm phone --off` removes them while it stays connected.

With several devices connected, set `ANDROID_SERIAL` to the serial of the one to use (`adb devices` lists them), as for `adb` itself. In PowerShell: `$env:ANDROID_SERIAL = "<serial>"`; in Bash: `ANDROID_SERIAL=<serial> pnpm phone`.

### Database schema and migrations

The schema is TypeScript in `apps/api/src/db/schema/`, one file per module re-exported from `schema/index.ts` (drizzle-kit reads only the index); migrations are SQL in `apps/api/drizzle/` (ADR-0005).

- **A changed schema needs a migration in the same PR:** run `pnpm db:generate` (`pnpm db:generate --name <what_changed>` gives the folder a readable name), read the generated SQL and commit it. CI fails when the schema and the committed migrations disagree.
- Define tables with `snakeCase.table(...)` from `drizzle-orm/pg-core`: Drizzle 1.0 sets the database casing per table, and ESLint rejects the plain `pgTable`.
- SQL that belongs to a schema change but that drizzle-kit cannot generate (a trigger on a new table, for example) is appended to the generated migration before it is committed, under a `-- Hand-written` comment.
- Data migrations and other SQL drizzle-kit cannot generate (extensions, for example) are custom migrations: `pnpm --filter api exec drizzle-kit generate --custom --name <name>`, then write the SQL.
- Migrations only go forward. Never edit one that is already on `main`; add a new one.
- `pnpm db:migrate` applies pending migrations to `DATABASE_URL`; `pnpm db:check` checks that the migrations are consistent (for example after merging two branches that each added one). It also creates or upgrades the job queue's tables (schema `pgboss`), which pg-boss manages itself and drizzle-kit does not see. The API and the worker never migrate on start-up.
- Stock changes go only through `apps/api/src/catalog/stock.repository.ts` (`decrementStock` for sales, `adjustStock` for corrections by a person, `writeOffStock` for units the system writes off): one conditional `UPDATE` plus a `stock_movements` row in the same transaction. The movement's `reason` says what happened; `note` is only for text a person wrote. Never write `product_variants.stock` directly.
- `pnpm db:seed` fills an empty local catalog with placeholders; `pnpm db:seed -- --reset` replaces it (localhost only).
- An integration run that is killed early can leave a `knopagift_test_<hex>` database behind; list them with `docker compose exec postgres psql -U knopagift -c "\l knopagift_test_*"` and drop them with `DROP DATABASE … WITH (FORCE)`.

### Admin endpoints

- Every route under `/v1/admin` is behind an admin session by default: the global `AdminAuthGuard` (`apps/api/src/admin-auth/`) decides by the matched route, so a new admin controller needs nothing to be protected. Never add `@PublicAdminRoute()`; only sign-in, enrolment and the device code use it, and `test/admin-auth-guard.e2e.test.ts` fails when the list of public admin routes changes.
- A sensitive admin action (irreversible delete, managing admins or passkeys) also needs a recent passkey confirmation (step-up, ADR-0006): call `assertRecentStepUp(session, now)` from `admin-session.ts` first; it answers `step_up_required`.
- Errors are `ProblemException(status, code)` with a code from `ERROR_CODES` in `packages/contracts` (RFC 9457, ADR-0004). A new code also needs a Ukrainian message in `apps/admin/src/i18n/uk.json`.
- An update of a catalog entity checks the `version` it was based on and raises it, in the transaction that locked the row (`apps/api/src/catalog/edits.ts`).
- A write that changes what the storefront shows collects cache tags (`storefront-tags.ts`) before and after the change, and passes them to `StorefrontCache.changed()` after the commit (ADR-0002).

## Workflow (GitHub Flow)

1. Pick an issue in **Ready** on the project board.
2. Branch from `main`: `<type>/<issue-number>-<short-slug>`, for example `feat/42-product-list` or `chore/9-repository-foundation`.
3. Commit in small steps (see below). Lint, typecheck and tests pass locally.
4. When the task is done, ask the owner: _"Issue #N is ready — may I open the PR?"_
5. **Only after approval**, open a PR using the template, with `Closes #N`.
6. CI must be green (see [CI](#ci)). Review together; discuss decisions in the PR.
7. Squash-merge into `main`. The PR title becomes the commit message (so it follows the commit rules below), and the issue closes automatically.

`main` is always deployable. Nobody pushes to `main` directly.

## Commits

[Conventional Commits](https://www.conventionalcommits.org/):

```text
<type>(<scope>): <summary in imperative mood>
```

- **Types:** `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`
- **Scopes:** `web`, `admin`, `api`, `ui`, `contracts`, `api-client`, `config`, `infra`, `docs`, `adr`, `deps`
- The scope is optional (`docs: fix a typo`), but when present it must be in the list. The summary starts with a lowercase letter.
- Example: `feat(admin): upload product photos from the camera`

The lists live in [`commitlint.config.js`](commitlint.config.js), which the `commit-msg` hook enforces; this file and `CLAUDE.md` must match it.

## Git hooks

`pnpm install` installs the hooks (husky):

- **pre-commit:** lint-staged runs ESLint (`--fix`) and Prettier on staged files, then [gitleaks](https://github.com/gitleaks/gitleaks) scans the staged changes for secrets.
- **commit-msg:** commitlint checks the message.

gitleaks is a separate program: install version 8.30.1, the one CI uses, once (8.19 is the minimum; Windows: `winget install gitleaks`; macOS: `brew install gitleaks`). Without it the hook warns and lets the commit through; the `secrets` check in CI scans the full history and fails on a finding.

Do not bypass the hooks with `--no-verify`. If a hook is wrong, fix the hook.

ESLint and TypeScript in `apps/web` need the route types that `next typegen` writes to `apps/web/.next/types`. After a fresh clone or `pnpm clean`, run `pnpm typecheck` (or `pnpm --filter web typegen`) once before committing web files, or the pre-commit ESLint fails on `LayoutProps` and `PageProps`.

API contract: after changing API routes, DTOs or `packages/contracts`, run `pnpm generate` and commit `apps/api/openapi.json` and `packages/api-client/src/generated/` with the change. Never edit those generated files by hand.

Formatting: `pnpm format` writes, `pnpm format:check` checks. Shared configs live in `packages/config` (TypeScript, ESLint, Prettier).

## CI

GitHub Actions runs on every pull request and on every push to `main`.

| Required check | Workflow                                         | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `verify`       | [`ci.yml`](.github/workflows/ci.yml)             | `pnpm install --frozen-lockfile`, `format:check`, `lint`, `typecheck`, `test`, `build`; `test:stories` in Chromium ([ADR-0012](docs/adr/0012-styling-and-design-system.md)); checks that no step changed tracked files; then the API contract drift check ([ADR-0004](docs/adr/0004-api-contract.md), rule 6), the database migration drift check, `db:migrate` on an empty PostgreSQL 18 service container and `test:integration` with Ubuntu's ffmpeg ([ADR-0005](docs/adr/0005-data-model-and-orm.md), rules 5 and 6). |
| `secrets`      | [`ci.yml`](.github/workflows/ci.yml)             | gitleaks 8.30.1 (checksum-verified release binary) scans the full git history.                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `pr-title`     | [`pr-title.yml`](.github/workflows/pr-title.yml) | commitlint checks the PR title, which becomes the commit message on `main` (see the repository settings below). Keep it under about 90 characters: GitHub appends ` (#N)`. Fix a failure by editing the title; the check re-runs on its own.                                                                                                                                                                                                                                                                              |

When a check fails:

- **Drift check** (_"run pnpm generate and commit"_): run `pnpm generate` locally and commit `apps/api/openapi.json` and `packages/api-client/src/generated/`.
- **Migration drift** (_"run pnpm db:generate and commit the migration"_): run `pnpm db:generate`, review the SQL and commit the new folder in `apps/api/drizzle/`. If `pnpm db:check` reports a conflict, two branches each added a migration: regenerate yours on top of `main`.
- **`secrets`**: a full-history scan means a finding in an old commit blocks every PR. Rotate the secret first, then add the finding's fingerprint to `.gitleaksignore`. Never rewrite history without the owner.

Repository settings, set by the owner in the GitHub UI (not in code):

- **Branch protection for `main`:** changes only through a pull request; required status checks `verify`, `secrets` and `pr-title`; the rule applies to admins too; no force-push or deletion. Branch protection requires no review approval, but the owner still approves every merge.
- **Pull requests:** allow squash merging only (merge commits and rebase merging off), with _Default commit message: Pull request title_. Without that setting a single-commit PR is squashed with the commit's own message, and the `pr-title` check protects nothing.

Notes:

- A new push to a PR cancels its previous run; runs on `main` are never cancelled.
- Turborepo's cache is restored on every run and saved only from `main`, so unchanged workspaces are not rebuilt; the drift check ignores the cache.
- `pr-title` reads `commitlint.config.js` from the PR itself, so review changes to that file with extra care.
- Every action is pinned to a commit SHA with its version in a comment. Dependabot ([`.github/dependabot.yml`](.github/dependabot.yml)) proposes updates weekly as `ci(deps): bump …` PRs.
- The PostgreSQL image in `compose.yaml` is pinned to an exact minor and Debian release (`postgres:18.N-<codename>`), because collation comes from glibc and a silent base-OS change could reorder text indexes. Dependabot proposes minor updates weekly as `build(deps): bump …` PRs; the next major is a planned upgrade (ADR-0005). CI must use the same tag as `compose.yaml`: Dependabot does not update the service container in `.github/workflows/ci.yml`, so a PR that bumps `compose.yaml` also bumps the image there.
- To upgrade gitleaks, change `GITLEAKS_VERSION` and `GITLEAKS_SHA256` in `ci.yml` together (the checksum is in the release's `gitleaks_<version>_checksums.txt`), and install the same version locally.

## Definition of Done

A task is done when:

- [ ] The acceptance criteria in the issue are met.
- [ ] Code is typed (no `any` without a comment explaining why), passes lint and is formatted (`pnpm format:check`).
- [ ] Tests cover the new behaviour (unit; e2e for user flows).
- [ ] A change that touches the database has a committed migration (`pnpm db:generate`) and passes `pnpm test:integration` against a local PostgreSQL (`pnpm db:up`).
- [ ] A change in `packages/ui` has stories in both themes, with long Polish and Ukrainian texts, and passes `pnpm test:stories`.
- [ ] User-facing text exists in every enabled locale (PL, EN, UK; admin in UK).
- [ ] It works on a phone and on desktop, in Chrome, Firefox and Safari.
- [ ] It is accessible: keyboard, screen-reader labels, contrast (WCAG 2.2 AA).
- [ ] Docs and ADRs are updated when behaviour or a decision changed.

## Decisions

A choice that is hard to reverse, affects several parts, or that we argued about gets an ADR. Copy [`docs/adr/template.md`](docs/adr/template.md), open it as a PR, discuss, merge when accepted.

## Secrets

Never commit secrets or real customer data. Configuration goes in `.env` (ignored); every variable is documented in `.env.example`.
