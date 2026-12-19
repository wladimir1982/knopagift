# 0002. Storefront rendering: cached by default, revalidated on events

- **Status:** Accepted
- **Date:** 2026-12-08
- **Deciders:** @wladimir1982, Claude
- **Issue:** #12

## Context

`apps/web` is a Next.js (App Router) storefront in three locales. We must decide when each page's HTML is produced, because that sets:

- **Speed and SEO:** product and category pages must load fast on phones and be fully indexable.
- **Freshness:** when Anastasiia edits a product in admin, the shop should show it within seconds; a one-of-a-kind item must show "Sold" right after it is paid.
- **Server load:** everything runs on one small VPS (€5–9 per month, see ADR-0008).
- **Correctness of money:** price and availability must never be wrong at the moment of purchase.

Traffic is modest and sales are counted in units, not thousands per minute.

## Options

### Option A — dynamic rendering on every request (SSR)

- **Pros:** always fresh; simplest mental model.
- **Cons:** slowest time to first byte; every visit costs CPU and an API call; the small VPS becomes the bottleneck.

### Option B — fully static site (SSG, `output: export`)

- **Pros:** fastest; can be served from a CDN only.
- **Cons:** every admin change needs a rebuild and deploy; no server features, so no cart, checkout or live availability. Not viable for a shop.

### Option C — hybrid: cached by default, revalidated on events

Next.js Cache Components: cached data and components (`"use cache"`, `cacheTag`, `cacheLife`) with Partial Prerendering — a static shell served instantly, dynamic parts streamed in.

- **Pros:** near-static speed; fresh within seconds via tag revalidation; low server load; dynamic only where needed.
- **Cons:** more concepts (tags, cache lifetimes, static vs dynamic boundaries); revalidation calls between API and storefront must be reliable.

## Criteria

| Criterion                        | Weight | A: SSR  | B: SSG         | C: Hybrid |
| -------------------------------- | ------ | ------- | -------------- | --------- |
| Speed on phones, Core Web Vitals | high   | medium  | best           | near best |
| Freshness after admin edits      | high   | instant | rebuild needed | seconds   |
| Cart, checkout, live features    | high   | yes     | no             | yes       |
| Load on one small VPS            | high   | high    | minimal        | low       |
| Implementation complexity        | medium | low     | low            | medium    |

## Decision

We choose **Option C: cached by default, revalidated on events.**

### Per-page strategy

| Page                                                 | Strategy                                                     | Invalidated by                                                                     |
| ---------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Home, category, collection pages                     | Cached                                                       | tags `category:{slug}`, `collection:{slug}`, `home` when a product in them changes |
| Product page                                         | Cached; "Add to cart" state and cart badge are dynamic holes | tag `product:{id}` on admin edit **and** when an order for it is paid              |
| Catalog with filters and sorting (`?color=…&sort=…`) | Cached shell; results rendered dynamically                   | per request, backed by short-lived API caching                                     |
| Search                                               | Dynamic                                                      | per request                                                                        |
| Cart, checkout, order status                         | Fully dynamic, never cached                                  | —                                                                                  |
| About, terms, privacy, returns                       | Static                                                       | build                                                                              |
| B2B calculator                                       | Static page; calculation runs in the browser                 | tag `pricing` for price tiers                                                      |

### Rules

- **Locales:** routes live under `[locale]` (`pl`, `en`, `uk`); locale detection runs in `proxy.ts` (Next.js 16's replacement for `middleware.ts`), following the rules in `docs/plan.md`.
- **Build-time prerendering** only for key pages (home, categories, top products). Other pages render on first request and are then cached, so build time does not grow with the catalog.
- **Revalidation path:** after every write that affects the storefront, the NestJS API calls `POST /api/revalidate` on the storefront with the affected tags. The endpoint is authenticated with a shared secret and accepts tags only.
- **Safety net:** every cached entry also has a time-based lifetime of a few hours, so a lost revalidation call cannot leave a stale page forever.
- **Price and availability** shown on product pages come from the cache (revalidated on edit and on payment). The server **re-validates price and stock at checkout** before creating the payment; the cached value is never the source of truth for money.

## Consequences

- **Positive:**
  - Product and category pages are served from cache: fast on phones, cheap on the VPS.
  - Admin edits appear on the site within seconds.
  - A sold one-of-a-kind item flips to "Sold" right after payment.
- **Negative / accepted trade-offs:**
  - Two places must agree on tag names (API and storefront): tag names are defined once in a shared package and imported by both.
  - A customer may, rarely, see a stale price or "in stock" for a few seconds; checkout re-validation catches it and explains the change.
  - The Next.js cache lives on the server's file system. This is correct for one instance; running several instances later requires a shared cache handler (for example Redis). Recorded for ADR-0008.
- **Follow-ups:**
  - #15 Skeleton: `[locale]` routing, `proxy.ts`, Cache Components enabled.
  - E2/E3: shared tag constants; `POST /api/revalidate`; API emits tags after writes.
  - E4: checkout re-validates price and stock; payment success revalidates `product:{id}`.
  - ADR-0008: note the single-instance cache assumption.

## Notes

- **2026-12-19 (#54):** a cached page carries the tag of every entity whose name or link it shows, not only of its main one. A product page with a category breadcrumb, for example, is tagged `product:{id}` **and** `category:{slug}`. Renaming a category emits its old and new slugs, its parent's slugs and `home`, not every product in it, so the storefront (E3) must follow this rule.
