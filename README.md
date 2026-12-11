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

Requires Node 24 (see `.nvmrc`) and pnpm via Corepack (`corepack enable`).

```bash
pnpm install
pnpm dev        # storefront :3000, admin :5173, API :4000 (Swagger UI at /docs)
```

Each app documents its environment variables in its own `.env.example`; the defaults work for local development without any `.env` file.

| Command          | What it does                                      |
| ---------------- | ------------------------------------------------- |
| `pnpm dev`       | Run every app and watch the shared packages       |
| `pnpm build`     | Build everything (Turborepo, cached)              |
| `pnpm lint`      | ESLint in every workspace and the repository root |
| `pnpm typecheck` | Type-check every workspace                        |
| `pnpm test`      | Run unit and smoke tests (Vitest)                 |
| `pnpm format`    | Format with Prettier (`format:check` only checks) |
| `pnpm clean`     | Remove build output and caches only               |

## Documentation

- [Project plan](docs/plan.md)
- [Architecture decision records](docs/adr/README.md)
- [Contributing: workflow, branches, commits, Definition of Done](CONTRIBUTING.md)

## License

Source is public for review and portfolio purposes; all rights reserved. See [LICENSE](LICENSE).
