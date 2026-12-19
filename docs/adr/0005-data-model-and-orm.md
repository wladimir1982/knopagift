# 0005. Data model and ORM: Drizzle ORM on PostgreSQL 18

- **Status:** Accepted
- **Date:** 2026-12-11
- **Deciders:** @wladimir1982, Claude
- **Issue:** #43

## Context

Only `apps/api` touches the database (ADR-0004). It needs a way to define the schema, query it with full types and evolve it with migrations. This ADR also fixes the PostgreSQL major version, so local development (#17), CI and production use the same one, and records the base conventions of the data model sketched in `docs/plan.md` (section 4). Where the database runs in production is ADR-0008.

What matters for KnopaGift:

- **Stock must never be oversold.** One stock count is shared by the storefront, B2B orders and craft fairs (E8). Checkout re-validates price and stock on the server (ADR-0002), so decrementing stock has to be an exact, atomic SQL operation inside the order transaction.
- **Search in Polish and Ukrainian.** PostgreSQL ships no Polish or Ukrainian stemming dictionary, so search will rely on the `unaccent` and `pg_trgm` extensions (`docs/plan.md`: PostgreSQL full-text first, Meilisearch later).
- **Migrations are reviewed like code.** One maintainer, every change goes through a PR, and CI already fails on generated-file drift (ADR-0004). Schema changes should be visible as SQL in the PR.
- **Timing.** In December 2026 both leading TypeScript ORMs are between major versions:
  - Prisma: 7.10 is stable; Prisma 8 is a rewrite (new core, new migration format) still in release candidate (8.0.0-rc.43 on 2026-12-11). After 8.0 ships, Prisma 7 gets bug and security fixes for 12 months.
  - Drizzle ORM: 0.45 is the stable line; 1.0 is in release candidate (1.0.0-rc.6 on 2026-11-20). 1.0 changes the relational query API and the migration folder format, but is not a rewrite.
- No deadline; production (E6) is months away. Portfolio value matters: the code should show deliberate SQL, not ORM magic.

## Options

### Option A — Prisma 7

- **Pros:** the most approachable schema language and relation API; mature migrations; large community; official NestJS recipe.
- **Cons:** a known forced migration to Prisma 8 (new core and migration format) within about a year; a `prisma generate` step; complex statements (conditional stock decrement with row locks, partial or expression indexes, trigram search) fall back to raw SQL; a third schema language (Prisma schema) next to Zod and SQL.

### Option B — Prisma 8 (release candidate)

- **Pros:** the future of Prisma; TypeScript or Prisma schema; extensible core.
- **Cons:** a rewrite still in release candidate, with breaking changes possible between candidates and announced gaps (for example migration squashing); new migration format (`ops.json`) instead of plain SQL; smaller body of production experience.

### Option C — Drizzle ORM 1.0 (release candidate)

- **Pros:** schema is plain TypeScript, no code generation and no engine binary; SQL-like query builder covers conditional updates, `FOR UPDATE`, partial indexes and full-text search without leaving the type system (`sql` template for the rest); `drizzle-kit` generates migrations as SQL files that we review and can edit; light at runtime; mainstream in TypeScript backends.
- **Cons:** release candidate, so a breaking change between candidates is possible; relations need more explicit code than Prisma; no official NestJS module (a small provider of our own).

### Option D — Kysely

- **Pros:** stable, excellent type-safe query builder, close to SQL.
- **Cons:** no schema-as-code: table types and migrations are written by hand and kept in sync by discipline; more boilerplate for one maintainer.

## Criteria

| Criterion                          | Weight | A: Prisma 7         | B: Prisma 8 RC | C: Drizzle 1.0 RC      | D: Kysely |
| ---------------------------------- | ------ | ------------------- | -------------- | ---------------------- | --------- |
| Exact SQL for stock and checkout   | high   | partly, raw SQL     | partly         | yes                    | yes       |
| Migrations as reviewable SQL       | high   | yes                 | no, `ops.json` | yes                    | by hand   |
| Stability and upgrade path         | high   | stable, forced move | unstable       | near-final, no rewrite | stable    |
| No extra code generation or binary | medium | `prisma generate`   | generation     | none                   | none      |
| Schema and types from one place    | medium | yes (Prisma schema) | yes            | yes (TypeScript)       | no        |
| Learning curve                     | medium | lowest              | low            | moderate               | highest   |
| Portfolio value                    | medium | high                | high           | high                   | niche     |

## Decision

We choose **Option C: Drizzle ORM 1.0 with the `pg` driver, on PostgreSQL 18.**

Drizzle gives us exact, typed SQL for the operations a shop cannot get wrong, migrations we read in every PR, and no generation step. Prisma 7 would mean a second migration within a year; Prisma 8 is not ready; Kysely leaves the schema without a single source. The release-candidate risk is acceptable because production is months away and 1.0 is close to final.

### ORM rules

1. **Versions are pinned exactly** (`drizzle-orm` and `drizzle-kit`, no `^`). Moving to the next candidate, and to 1.0 stable, is its own PR with the release notes checked.
2. **Schema** lives in `apps/api/src/db/schema/` as TypeScript, one file per module (catalog, orders, fairs, …). TypeScript uses camelCase; the database uses snake_case (Drizzle `casing: "snake_case"`), plural table names (`products`, `product_translations`).
3. **The database schema is not the API contract.** API shapes stay in `packages/contracts` (ADR-0004); services map rows to contract types. Drizzle's own Zod schemas are not used for the API, so there is still one source of truth per layer.
4. **Migrations** are generated by `drizzle-kit` into `apps/api/drizzle/`, committed and reviewed as SQL. Data migrations are written by hand in the same folder. Migrations only go forward. They run as a separate deploy step before the new API version starts, never on API start-up.
5. **CI** fails when the schema and the committed migrations disagree (the same idea as the contract drift check), and applies all migrations to an empty PostgreSQL 18 before integration tests.
6. **Tests touching the database** run against a real PostgreSQL 18 (Docker locally, a service container in CI). The database is not mocked.
7. **NestJS integration** is a small `DatabaseModule` that provides one Drizzle instance over a `pg` pool. Transactions are explicit (`db.transaction(...)`), passed to the services that take part.
8. **OpenAPI generation must not need the database** (`apps/api/src/openapi.ts`, #38): the database module connects lazily or is replaced there.

### PostgreSQL

- **Version 18**, the same major everywhere (Docker image `postgres:18` in #17 and CI). It has native `uuidv7()`. PostgreSQL 19 was released in November 2026; we revisit the upgrade before launch (E6), once hosting and tooling support it and 19.2+ is out. With a small database the upgrade is a dump and restore.
- **Extensions:** `unaccent` (search ignores Polish diacritics: ą, ł, ż…) and `pg_trgm` (typo-tolerant search). Both ship with the official image and are enabled by the first migration.

### Data model conventions

- **Primary keys:** UUIDv7 (`uuidv7()` default): time-ordered, safe to expose, no sequential leaks.
- **Public identifiers:** products and categories have a per-locale `slug` in their translations; URLs never contain UUIDs.
- **Order code:** every order also gets a short public code such as `KG-7K3M9Q`: six characters from Crockford's Base32 alphabet (digits and letters without I, L, O, U), random, unique by constraint (regenerated on collision). It is easy to read out on the phone, cannot be confused (0/O, 1/I) and does not reveal how many orders the shop has. Invoice numbers are not order codes: invoices and their legal numbering stay in Systim.
- **Money:** integer minor units in an `integer` column next to a `currency` column (ADR-0004). No floating point and no `numeric` in application code.
- **Time:** every timestamp is `timestamptz` stored in UTC; every table has `created_at` and `updated_at`.
- **Translations:** a separate `*_translations` table per translatable entity, one row per locale (`docs/plan.md`, section 4).
- **Lifecycle instead of deletes:** products follow draft → published → hidden → archived; only drafts can be deleted. Order items keep a snapshot of name, variant and price at the time of purchase, so orders never change when products do.
- **Stock:** the current count lives on the variant and is decremented with one conditional statement (`… SET stock = stock - n WHERE id = … AND stock >= n`) inside the order transaction; zero affected rows means "not enough stock" and the order fails cleanly. Every change (online order, fair taken / returned / sold, manual correction) is also written to an append-only `stock_movements` log in the same transaction, which gives Anastasiia a history and E8 its fair analytics.
- **Personal data:** customer erasure anonymises personal fields instead of deleting rows that accounting still needs; details in ADR-0006.

### Out of scope

- Where PostgreSQL runs in production, backups and connection pooling: ADR-0008.
- Whether prices are stored per currency (PLN and EUR) or converted: ADR-0009, together with checkout. The model above supports both.

## Consequences

- **Positive:**
  - Stock and checkout logic is exact SQL with full types; overselling is prevented by the database, not by timing.
  - Every schema change is reviewable SQL in a PR, and CI catches a forgotten migration.
  - No generation step or engine binary in the API; the build stays as it is.
  - One PostgreSQL version from laptop to production.
- **Negative / accepted trade-offs:**
  - A release-candidate dependency: possible breaking changes until 1.0 is stable; mitigated by exact pins and upgrade PRs.
  - Relations and joins take more explicit code than in Prisma.
  - A small amount of NestJS wiring of our own.
- **Follow-ups:**
  - #17: Docker Compose with `postgres:18`, `unaccent` and `pg_trgm` available, documented in `.env.example`.
  - New task (E2): database module in `apps/api` — Drizzle and `pg`, `drizzle.config.ts`, first migration (extensions), `db:generate` / `db:migrate` scripts, CI drift check and a PostgreSQL service for integration tests.
  - ADR-0008 (hosting and database), ADR-0009 (prices per currency), ADR-0006 (personal data erasure).
  - `docs/plan.md`: replace "Prisma or Drizzle" with Drizzle ORM (ADR-0005).

## Notes

- **2026-12-11 (#45):** Drizzle 1.0.0-rc.6 removed the `casing` option. snake_case is applied per table with `snakeCase.table(...)`, and ESLint forbids `pgTable`, `pgView`, `pgMaterializedView`, `pgSchema` and `camelCase` so the convention cannot be bypassed. The decision (snake_case in the database) is unchanged.
- **2026-12-11 (#53):** two refinements of the conventions above. Translation and link tables (`*_translations`, `product_collections`) use their natural composite primary key, such as `(product_id, locale)`, instead of a UUIDv7: nothing references their rows, and the key is the uniqueness rule. Append-only tables (`stock_movements`) have `created_at` only: a trigger rejects `UPDATE` and `DELETE`, so `updated_at` would never change. `updated_at` is set to the database's `now()`, so both timestamps come from one clock.
- **2026-12-19 (#54):** `categories`, `collections` and `products` have an integer `version` that every admin update checks and raises. It is not `updated_at`, because JavaScript dates drop PostgreSQL's microseconds. Variants with stock movements are archived (`archived_at`) instead of deleted, because the append-only log references them; a SKU is unique among live variants only.
- **2026-12-20 (#59):** stock the system writes off has its own movement reasons, `variant_archived` and `availability_changed`, instead of an `adjustment` with a fixed text; `note` is only for text a person wrote. Movements written before this stay as they are, because the log is append-only.
