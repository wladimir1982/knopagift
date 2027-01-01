# KnopaGift — instructions for Claude

Online shop for handmade gifts: Next.js storefront, Vite + React admin PWA, NestJS API, TypeScript monorepo. Read these before working:

- [`docs/plan.md`](docs/plan.md) — goals, decisions, data model, epics
- [`docs/adr/`](docs/adr/README.md) — accepted architecture decisions (binding)
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — workflow, commits, Definition of Done

## Language

- **Talk to Volodymyr in Ukrainian.**
- **Write everything in the repository in English:** code, comments, commit messages, branch names, issues, PR titles and descriptions, docs.
- Admin UI text is Ukrainian and storefront text is PL / EN / UK, always in translation files, never hard-coded in components.

## Roles

- **Volodymyr** (@wladimir1982) — product owner and reviewer. Approves opening every PR and every merge.
- **Claude in the cloud session** — architect and PM: plan, ADRs, issues, PR reviews.
- **Claude Code in IntelliJ** — implementation: one issue per branch, runs apps and tests locally.

The repository is the shared memory. If a decision is made in chat, it goes into `docs/plan.md` or an ADR before code depends on it.

## Hard rules

1. **Never commit to `main`.** Work on a branch named `<type>/<issue>-<slug>`, e.g. `feat/42-product-list`.
2. **Never push, open a PR or merge without Volodymyr's explicit approval in the current conversation.** When a task is done, ask: "Issue #N is ready — may I open the PR?" and wait.
3. **One issue per branch and per PR.** Reference it: `Closes #N` (or `Refs #N` when the PR does not finish it).
4. **Conventional Commits:** `<type>(<scope>): <summary>`; types `feat fix docs style refactor perf test build ci chore revert`; scopes `web admin api ui contracts api-client config infra docs adr deps`. The scope is optional but must be from the list; the lists live in `commitlint.config.js` and the `commit-msg` hook enforces them. Never bypass hooks with `--no-verify`.
5. **Follow accepted ADRs.** To deviate, stop and propose a new ADR instead of coding around it.
6. **No new runtime dependency without saying why** in the PR description.
7. **Never read, print or commit secrets.** `.env` is off limits; document variables in `.env.example`.
8. **Never invent product facts** (prices, materials, sizes) in seed data or copy; use clearly fake placeholders.
9. **Commit after every completed step** on the task branch. Committed work can always be recovered; uncommitted work cannot.
10. **Avoid destructive commands.** For cleanup use `pnpm clean` (removes only build output and caches). Recursive deletes, `git clean`, `git restore`, `git checkout -- …`, `git stash drop/clear` and `git branch -D` always require Volodymyr's confirmation; explain what will be lost before asking.

## Architecture in one screen

```text
apps/web        Next.js App Router storefront   ADR-0002: cached by default, tag revalidation
apps/admin      Vite + React SPA, PWA           ADR-0003: TanStack Router + Query, RHF + Zod
apps/api        NestJS REST API                 ADR-0004: /v1/public, /v1/account, /v1/admin, /v1/webhooks
packages/contracts   Zod schemas, enums, cache-tag names — single source of truth
packages/api-client  typed client: orval output in src/generated/ + hand-written src/http.ts
packages/ui          design system + Storybook
packages/config      shared tsconfig, ESLint, Prettier
```

- **Never edit by hand:** `packages/api-client/src/generated/` and `apps/api/openapi.json`. Change the API (or the schemas in `packages/contracts`) and run `pnpm generate`. Everything else in `packages/api-client` (`src/http.ts`, `src/index.ts`, `src/query.ts`) is hand-written.
- Each app configures the client once, in `src/api.ts` (`configureApiClient({ baseUrl })`), and every API caller imports from that module. The package never reads environment variables.
- Apps never touch the database directly; only `apps/api` does.
- Validation schemas live in `packages/contracts` and are reused by API and forms.
- Money is integer minor units plus currency: `{ amount: 4200, currency: "PLN" }`.
- Dates are ISO 8601 in UTC on the wire.
- Packages expose a public API through `exports`; no deep imports into another package.
- Admin forms autosave drafts to IndexedDB; writes need a connection (ADR-0003).
- Price and stock are re-validated on the server at checkout; cache is never the source of truth for money (ADR-0002).

## Commands

```bash
pnpm install          # install all workspaces
pnpm dev              # run web, admin, api and its background worker
pnpm build            # build everything (Turborepo)
pnpm lint             # ESLint (type-aware) in every workspace and the repository root
pnpm typecheck        # tsc --noEmit across workspaces
pnpm test             # unit tests (Vitest; node:test for scripts/), no database needed
pnpm test:integration # tests against real PostgreSQL (*.integration.test.ts; needs pnpm db:up and ffmpeg)
pnpm test:stories     # every story of packages/ui in Chromium, light and dark (axe, 44 px targets, overflow)
pnpm storybook        # Storybook of packages/ui on http://localhost:6006
pnpm phone            # open the running apps on an Android phone over USB (--off undoes it)
pnpm format           # Prettier (format:check to verify only)
pnpm generate         # write apps/api/openapi.json and regenerate packages/api-client
pnpm clean            # remove build output and caches only
pnpm db:up            # start local PostgreSQL 18 (Docker Compose) and wait until healthy
pnpm db:down          # stop it; data stays in the volume (reset: README, deletes data)
pnpm db:logs          # follow the PostgreSQL logs
pnpm db:generate      # schema in apps/api/src/db/schema → new SQL migration in apps/api/drizzle
pnpm db:migrate       # apply pending migrations to DATABASE_URL (never on API start-up)
pnpm db:check         # check that the committed migrations are consistent
pnpm db:seed          # placeholder catalog in an empty local database (-- --reset replaces it)
pnpm --filter <app> <task>   # run a task for one workspace
```

After any change to API routes, DTOs or `packages/contracts`, run `pnpm generate` and commit the result; the `verify` check in CI fails on drift.

After any change to the database schema (`apps/api/src/db/schema/`), run `pnpm db:generate`, review the SQL and commit the migration; CI fails when they disagree. Define tables with `snakeCase.table` (Drizzle 1.0 has no global casing option). Never edit a migration that is on `main`.

A `PostToolUse` hook (`.claude/hooks/format-and-lint.mjs`) runs ESLint `--fix` and Prettier on every file you edit; if ESLint errors remain it reports them and you must fix them before moving on.

## Environment

- Development on Windows in IntelliJ IDEA; production on Linux. Line endings are LF (`.gitattributes`).
- Node 24 (`.nvmrc`), pnpm via Corepack.
- Use cross-platform scripts (Node), not Bash-only one-liners, in `package.json` and hooks.

## Definition of Done

See `CONTRIBUTING.md`. Before asking to open a PR: lint, typecheck, tests, build and `pnpm format:check` pass; `pnpm test:stories` passes when `packages/ui` changed; texts exist in every enabled locale; the change works at a phone viewport; run the `code-reviewer` agent on the diff and fix what it finds.
