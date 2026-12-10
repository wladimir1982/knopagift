# 0004. API contract: REST + OpenAPI, Zod schemas as the single source of truth

- **Status:** Accepted
- **Date:** 2026-12-09
- **Deciders:** @wladimir1982, Claude
- **Issue:** #14

## Context

Two frontends talk to one NestJS API (ADR-0003):

- `apps/web` — Next.js storefront that fetches on the server and caches by tags (ADR-0002).
- `apps/admin` — Vite SPA with TanStack Query and React Hook Form.

The API also exchanges data with external services that are all REST or webhooks: payments, InPost, Resend, Telegram, and later Allegro and Etsy.

We want types to flow from the API to every button without hand-written duplicates, validation rules defined once, readable API documentation, and a setup that stays simple for one developer.

## Options

### Option A — REST + OpenAPI + generated client

- **Pros:** native NestJS support; plain `fetch` works with Next.js cache tags; same style as every external integration; Swagger UI for free; industry standard.
- **Cons:** a code-generation step; the OpenAPI document must be kept accurate.

### Option B — tRPC

- **Pros:** end-to-end types with no code generation; excellent developer experience in a TypeScript monorepo.
- **Cons:** no first-class NestJS integration; TypeScript-only clients; custom wrappers needed for Next.js cache tags; no standard documentation; couples clients to server code.

### Option C — GraphQL

- **Pros:** flexible queries; strong typing via codegen; native NestJS module.
- **Cons:** solves a problem we do not have (many clients with different data needs); N+1 queries and DataLoaders; harder HTTP caching; awkward file uploads; more code.

## Criteria

| Criterion                          | Weight | A: REST + OpenAPI | B: tRPC        | C: GraphQL       |
| ---------------------------------- | ------ | ----------------- | -------------- | ---------------- |
| End-to-end types                   | high   | yes, via codegen  | yes, native    | yes, via codegen |
| Fit with NestJS                    | high   | native            | third-party    | native, verbose  |
| Fit with Next.js tag caching       | high   | plain `fetch`     | custom wrapper | hard             |
| External integrations and webhooks | medium | same style        | TS-only        | mixed            |
| Documentation                      | medium | Swagger UI        | none           | GraphiQL         |
| Complexity for our data model      | medium | low               | low            | high             |

## Decision

We use **REST with an OpenAPI description and a generated client**, with **Zod schemas as the single source of truth**.

### Schema flow

```text
packages/contracts    Zod schemas: Product, Order, Fair, …  (single source of truth)
    │
    ├──► apps/api       validates requests with the same schemas (nestjs-zod)
    │                   and generates OpenAPI from them → Swagger UI at /docs
    │
    ├──► apps/admin     React Hook Form validates forms with the same schemas
    │
    └──► OpenAPI ──► orval ──► packages/api-client
                               ├─ TanStack Query hooks for admin
                               └─ fetch functions with cache tags for web
```

- **Zod instead of `class-validator` DTOs.** One schema validates the admin form, validates the API request and produces the documentation. A changed field shows up as a type error everywhere it is used. This departs from the default NestJS style on purpose: class-based DTOs cannot be reused in frontend forms.
- **`packages/contracts`** holds Zod schemas, shared enums and the cache-tag names (ADR-0002). It has no runtime dependencies besides Zod.

### API rules

1. **Three surfaces with hard boundaries:**
   - `/v1/public/*` — storefront catalog: read-only, published data only, no authentication, cacheable.
   - `/v1/account/*` — signed-in customers (retail and companies): orders, addresses, company profile, reorders. Customer session, never cached. Planned for E4/E5; guest checkout always remains available.
   - `/v1/admin/*` — admin: everything behind an admin session.
     Customer and admin sessions are fully separate (different cookies, different tables, different guards), so a customer account can never reach the admin surface. Authentication for both is decided in ADR-0006.
     Webhooks from external services live under `/v1/webhooks/*` and are verified by signature.
2. **Versioning** with a `/v1` path prefix from day one.
3. **Errors** follow RFC 9457 (`application/problem+json`) with a stable machine-readable `code`; the admin maps codes to Ukrainian messages, the storefront to the current locale.
4. **Pagination** by page number: `?page=N&limit=24`, returning `items`, `page`, `limit`, `total`. It matches the storefront URLs (ADR-0002); cursor pagination is not needed at our scale.
5. **Naming:** plural resource nouns, kebab-case paths, camelCase JSON, ISO 8601 dates in UTC, money as integer minor units plus currency code (`{ "amount": 4200, "currency": "PLN" }`).
6. **Contract check in CI:** the OpenAPI document and `packages/api-client` are regenerated in CI; if the result differs from what is committed, the build fails.

## Consequences

- **Positive:**
  - Types and validation are defined once and shared by API, admin and storefront.
  - The storefront uses plain `fetch` with Next.js cache tags.
  - Swagger UI documents the API for us and for reviewers.
  - The public / account / admin split makes the security boundary visible in every URL.
- **Negative / accepted trade-offs:**
  - A generation step: changing the API means running `pnpm generate` (automated in the dev script and enforced in CI).
  - `nestjs-zod` is a community package; if it stalls, the fallback is `zod-to-openapi` with a thin validation pipe of our own.
  - Money as minor units needs formatting helpers everywhere it is displayed.
- **Follow-ups:**
  - #15 Skeleton: add `packages/contracts` and `packages/api-client`; Swagger UI at `/docs` in non-production environments.
  - #16 Tooling: `pnpm generate` task in Turborepo.
  - #18 CI: contract drift check.
  - ADR-0006: authentication for `/v1/admin/*` and `/v1/account/*` (passwordless for customers).
