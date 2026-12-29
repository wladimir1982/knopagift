# KnopaGift — project plan

_Last updated: 2026-12-09. Decisions here change only through a new [ADR](adr/README.md)._

## 1. Goal and context

KnopaGift is an online shop for Anastasiia Sydorovska's handmade products, for retail customers and companies, with online payment from the first release. It is also a full-stack portfolio project: from idea to production.

**What the 2026 market test showed**

- Dried-flower bouquets: no demand.
- "Nitka i Sosna" Christmas catalog with e-mail outreach: ~1,500 e-mails, ~18 positive replies, 2 corporate orders.
- Allegro and Etsy: a few orders for Christmas sets.
- Craft fairs: plush toys sell well.
- Facebook page: occasional posts, low reach.

**Conclusion:** the site does not replace these channels; it becomes their hub. Outreach e-mails, Facebook, QR codes at fairs and on business cards lead to the site; products from the site are later synced to Allegro and Etsy.

**Brand story.** Knopa is the puppy Anastasiia had chosen and paid for before the landlord forbade pets. The puppy never came home; the name became the brand. Knopa and Persyk, the ginger cat brought from Odesa, are the mascots: illustrations, About page, empty cart, 404.

**Success looks like**

- First paid online orders from retail customers.
- First corporate request through the on-site calculator instead of a PDF.
- Anastasiia adds and edits products from her phone without help.
- Lighthouse 90+ on mobile; WCAG 2.2 AA.
- A public repository worth showing: ADRs, Storybook, tests, CI/CD.

## 2. Decisions so far

| Topic               | Decision                                                                                                                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Brand               | KnopaGift for the whole range; "Nitka i Sosna" stays as the Christmas collection name                                                                                                                                                       |
| First release       | Full shop with on-site payment, plus a section for companies                                                                                                                                                                                |
| Storefront locales  | PL (default), EN, UK at launch; DE next; FR, IT based on analytics; no Russian                                                                                                                                                              |
| Admin locale        | Ukrainian                                                                                                                                                                                                                                   |
| Repository language | English for all code, docs, issues and PRs                                                                                                                                                                                                  |
| Shipping            | Poland first; infrastructure EU-ready; EU enabled after an accountant confirms how the VAT exemption (ZW) and OSS apply                                                                                                                     |
| Admin               | Usable on any device; responsive PWA                                                                                                                                                                                                        |
| Stack               | Next.js storefront + Vite React admin + NestJS API, TypeScript throughout                                                                                                                                                                   |
| Repository          | Public on GitHub                                                                                                                                                                                                                            |
| Budget              | €10–25 per month plus domain                                                                                                                                                                                                                |
| Deadlines           | None; quality, responsiveness and scalability first                                                                                                                                                                                         |
| Design              | Done by us; original, no template look                                                                                                                                                                                                      |
| 360° photos         | An ordered set of frames (ADR-0011); real frames or frames synthesised by AI from real views, compared on one or two products in E7                                                                                                         |
| Product media       | Photos and short videos from the phone or the PC, edited before upload (Photoroom) for one style; AI-generated media only for atmosphere and always labelled (ADR-0011)                                                                     |
| Fairs               | Craft-fair management in the admin: planning, sales at the stand, analytics (epic E8, after E2)                                                                                                                                             |
| Domain              | `knopagift.com` primary, registered at Cloudflare Registrar on 2026-12-22 with DNS on Cloudflare; `knopagift.pl` redirects to `/pl` (not registered yet); subdomains `admin.` and `api.`; `.eu` not used as primary (requires EU residency) |

## 3. Architecture

```text
 Customer (browser, any device)          Anastasiia (phone or PC, PWA)
              │                                      │
              ▼                                      ▼
   ┌───────────────────────┐            ┌───────────────────────┐
   │ apps/web · Next.js    │            │ apps/admin · Vite     │
   │ SSR, SEO, PL/EN/UK    │            │ React, PWA, Ukrainian │
   └───────────┬───────────┘            └───────────┬───────────┘
               └── ui · contracts · api-client · config ───┘
                                  │ REST + OpenAPI
                                  ▼
                    ┌───────────────────────────┐
                    │ apps/api · NestJS         │
                    │ catalog, orders, B2B,     │
                    │ content, media            │
                    └─────┬──────────┬──────────┬┘
                          ▼          ▼          ▼
                    PostgreSQL  Cloudflare R2  External services
                                (media, CDN)   Stripe/P24, InPost,
                                               Resend, Claude API,
                                               Telegram
```

A modular monolith, no microservices. A new feature is a new NestJS module plus pages in `web` or `admin`. The apps never touch the database directly; the client is generated from the API's OpenAPI description.

| Layer                 | Technologies (final choice in ADRs)                                                                                                                                         |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Storefront `apps/web` | Next.js App Router, React, TypeScript, next-intl, Tailwind CSS 4 (ADR-0012), Motion, GSAP                                                                                   |
| Admin `apps/admin`    | Vite, React, TanStack Router, TanStack Query, React Hook Form + Zod, PWA                                                                                                    |
| API `apps/api`        | NestJS, OpenAPI / Swagger, Drizzle ORM (ADR-0005); background worker with a pg-boss queue (ADR-0011)                                                                        |
| Database              | PostgreSQL 18                                                                                                                                                               |
| Shared packages       | `packages/ui` (Tailwind CSS 4, React Aria Components, ADR-0012) + Storybook, `packages/contracts` (Zod schemas, ADR-0004), `packages/api-client` (orval), `packages/config` |
| Quality               | Vitest, Playwright, ESLint, Prettier, commitlint, gitleaks                                                                                                                  |
| Infrastructure        | Docker, GitHub Actions, Coolify, Cloudflare                                                                                                                                 |

## 4. Product data model

Category, collection and availability are three independent axes: _what it is_, _what it is for_, _how you get it_. Conventions (ids, money, order codes, stock) in ADR-0005.

| Entity                | Key fields                                                                                  | Purpose                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Category              | name, slug, parent (max 2 levels)                                                           | What it is: toys → amigurumi, ornaments, car accessories, pet textiles                                     |
| Collection            | name, season, active dates                                                                  | What it is for: Christmas, Easter, wedding, First Communion, corporate; many-to-many                       |
| Product               | kind (product, accessory), status, availability, lead time, tags                            | The product card; an accessory (bed, glasses, gift box) is never sold alone (ADR-0017)                     |
| ProductTranslation    | locale, name, description, story, SEO fields                                                | One row per locale; description and story in a small Markdown subset (ADR-0017)                            |
| ProductMedia          | type (image, video, 360° set, 3D model), order, primary, alt text, poster, provenance, tags | Photos and videos from the phone or the PC (ADR-0011), tagged with a variant and add-on choices (ADR-0017) |
| Variant               | colour, size, own price, stock                                                              | Variants of one product                                                                                    |
| AddOnGroup            | label, max choices, max quantity, required; choices point to accessory variants             | Bed, glasses, gift box offered by a product (ADR-0017)                                                     |
| PersonalizationOption | type (text, choice, logo file), limits                                                      | Name on an angel, logo: e-mail quotes for now; a text add-on needs a new ADR                               |
| PriceTier             | min quantity, unit price                                                                    | B2B price steps, minimum order                                                                             |
| InterestRequest       | product, e-mail, locale, date                                                               | "I want this": demand counter                                                                              |
| Order / OrderItem     | status, payment, shipping, name and price snapshot                                          | Orders do not change when products do                                                                      |
| Quote (B2B)           | company, quantity, logo, status, PDF                                                        | Quote requests from companies                                                                              |

**Availability**

| Type            | Customer sees                                    | Example                            |
| --------------- | ------------------------------------------------ | ---------------------------------- |
| `in_stock`      | "Buy", N in stock                                | Ready Christmas sets               |
| `one_of_a_kind` | "Buy"; after sale "Sold" + "Make one like it"    | A unique sewn cat doll             |
| `made_to_order` | "Order", ready in X days                         | Angel with a name                  |
| `on_request`    | "I want this" instead of "Buy"; collects e-mails | Car-window cats with custom prints |

**Fairs (epic E8):** Fair, Organizer, FairExpense, FairStockItem (taken / returned), FairSale. A fair sale decreases stock like an online order, so stock stays correct across channels.

**Lifecycle:** draft → published → hidden → archived. Only drafts can be deleted; published products are archived because orders reference them.

**Catalog schema (#53):** variant labels are translated (`product_variant_translations`); a product without options has one default variant without a label. Rows a product owns (translations, variants, collection links) are deleted with it, so a draft is deleted in one statement; references (category, parent category, stock movements) block deletes, so a draft with stock movements can only be archived. A category is required while a product is published or hidden, not for drafts or archived products, so such a draft can be archived without one. Accessories never need one (ADR-0017). Add-on groups, their translations and choices are deleted with the product, and a variant offered as a choice cannot be deleted (#69). `stock_movements` is append-only (a trigger rejects `UPDATE` and `DELETE`). Rules that span tables are enforced in the service layer: at least one live variant per product, at most two category levels, and a stock count exactly when the availability tracks stock (`in_stock`, `one_of_a_kind`).

**Admin catalog rules (#54):**

- **Publishing** needs a Polish name and slug, a category, a price above zero on every live variant, stock set when the availability tracks it, and a lead time for `made_to_order`. Products and accessories also need a ready primary image with an alt text in every enabled locale (#73); it is checked when publishing and when media changes, so products published before the rule can still be edited. A published or hidden product cannot be edited into breaking these rules. Categories and collections have no draft state, so they always have a Polish translation.
- **Price not set yet** is `NULL`, never 0.
- **Removing a variant** deletes it when it has no stock movements and archives it (`archived_at`, hidden from every list) when it has. Archiving first writes the units left off to zero with a `variant_archived` movement in the same transaction (#59). The last live variant can be neither deleted nor archived.
- **Archived products** are read-only. Restoring returns a product to hidden when it passes the publishing rules, the one-of-a-kind limit included, otherwise to draft.
- **Changing the availability** to one without stock writes the remaining units off with an `availability_changed` movement and sets stock to `NULL`; changing it back starts at 0 without a movement.
- **One of a kind** (#59): a `one_of_a_kind` product has exactly one live variant, with a stock of 0 or 1. Creating or updating the product, adding a variant, raising the stock, publishing or switching to this availability is refused with 422 `one_of_a_kind_limit`, listing what to fix, when it would break the rule.
- **Stock movement reasons** say why stock changed, so the admin can translate them; the `note` is only for text a person wrote.
- **Slugs** are Latin in every locale (`^[a-z0-9]+(-[a-z0-9]+)*$`), made from the name (Ukrainian by the official 2010 transliteration, Polish without diacritics) and editable. Changing the name never changes an existing slug. Redirects from old slugs of published pages belong to E3.
- **Versions:** categories, collections and products carry a `version`; an update based on an older one is refused. A product's version covers its translations and variants, but not stock.
- **Deleting** a category, collection, draft or variant needs a recent passkey confirmation (ADR-0006, irreversible deletes). Deleting a whole category, collection or draft does not check its version; the step-up is the safeguard.

**Accessories and add-on groups (#70, ADR-0017):**

- **Kind** is set when a product is created and never changes. An accessory needs no category, belongs to no collections, has no add-on groups, and is `in_stock` or `made_to_order` only; a unique accessory is `in_stock` with a stock of 1.
- **Groups** are edited under the product's `version`. A draft may have incomplete groups. A published or hidden product needs a label in every enabled locale on every group; anything missing is listed in `product_not_publishable`.
- **Live choices** (accessory published, variant priced and not archived) are checked in every group when the product is published, and in one group when that group of a published or hidden product is added or changed. So archiving an accessory never blocks other edits of a published product. A group left without live choices is not shown on the storefront.
- **A choice** can be added for a live variant of a draft, published or hidden accessory; customers see it once the accessory is published. A variant that is offered cannot be deleted (`accessory_in_use`): remove the choice first. With stock history it is archived as usual, which hides the choice.
- **Removing a group** needs no passkey confirmation: the accessories stay.
- **Cache tags:** changing an accessory, its variants or its stock refreshes `product:{id}` of every published product that offers it.
- **Description and story** of a product are checked by the parser in `packages/contracts` (`parseMarkdown`), and the storefront renders the tree it returns. Each is at most 10,000 characters per locale. Descriptions of categories and collections stay plain text.
- **The public catalog API** belongs to E3, designed together with routing, caching and SEO.

**Listing:** a "Show more" button that updates `?page=N`; every page is reachable on its own for SEO; filters and sorting live in the URL. Search: PostgreSQL full-text first, Meilisearch later.

## 5. Localisation

- Locale in the URL: `/pl/…`, `/en/…`, `/uk/…` with `hreflang`.
- Locale resolution: cookie (manual choice) → browser language (`Accept-Language`) → Polish.
- Automatic redirect only from `/`, never for crawlers.
- Locale is never taken from geolocation; geolocation only suggests shipping country and currency.
- Locale, shipping country and currency (PLN, EUR) are independent settings.
- Polish is mandatory: product information for Polish consumers must be in Polish.
- "AI" is written in Latin letters in every language, never "ШІ".
- Translations in admin: Anastasiia writes in Ukrainian, AI drafts PL/EN, she reviews and saves. Locales nobody on the team reads (DE) need a separate review decision.

## 6. Design

"Wow" in two or three signature moments; everything else calm and fast. Cart and checkout are boringly reliable.

- **Art direction from the craft, not from trends:** yarn, kraft paper, boxes, thread textures instead of glassy gradients.
- **Signature motifs:** the button (_knopa_), a thread that stitches the page together on scroll, the mascots Knopa and Persyk.
- **Fonts** must cover Polish (ą ę ł ż) and Cyrillic (ї є ґ); sources: Fontshare, Google Fonts.

| Tool                 | Use                                                     |
| -------------------- | ------------------------------------------------------- |
| Motion               | Component animation, gestures                           |
| GSAP + ScrollTrigger | Scroll scenes: parallax, the thread, collection reveals |
| Lenis                | Smooth scrolling                                        |
| View Transitions API | Product photo "flies" from card to product page         |

Required: `prefers-reduced-motion` and Core Web Vitals budgets.

| Level                      | Where                                                  | Tools                                                         |
| -------------------------- | ------------------------------------------------------ | ------------------------------------------------------------- |
| 360° spin                  | Most products                                          | 8–72 frames (ADR-0011), own viewer                            |
| 3D model or Gaussian splat | 3–5 flagship products                                  | Polycam or KIRI Engine, `<model-viewer>` or React Three Fiber |
| 3D scene on the home page  | One signature moment                                   | React Three Fiber, lighter fallback for weak phones           |
| Configurator               | Personalization: angels, cats with beds and gift boxes | Options with layered 2D images (ADR-0017)                     |

**Process:** moodboard (Awwwards, Godly, Mobbin) → 2–3 art-direction prototypes → design tokens → components in Storybook.

## 7. Infrastructure

| What                             | Service                                                                                                                            | Approx. cost                     |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| DNS, CDN, protection             | Cloudflare                                                                                                                         | free                             |
| Photos, 360° sets, 3D models     | Cloudflare R2                                                                                                                      | free up to 10 GB, no egress fees |
| web + admin + api + PostgreSQL   | Hetzner VPS + Coolify (Docker)                                                                                                     | ~€5–9 / month                    |
| Database backups                 | Daily to R2                                                                                                                        | ~0                               |
| Customer e-mail                  | Resend                                                                                                                             | free up to 3,000 e-mails / month |
| Errors                           | Sentry                                                                                                                             | free tier                        |
| Analytics                        | Plausible or Umami (cookie-free)                                                                                                   | €0–9 / month                     |
| CI/CD                            | GitHub Actions                                                                                                                     | free for public repositories     |
| AI descriptions and translations | Claude API                                                                                                                         | cents per product                |
| Domains                          | `knopagift.com` at Cloudflare Registrar (~$11 / year) + `knopagift.pl` (redirect)                                                  | ~PLN 100–150 / year for both     |
| Temporary landing page           | Cloudflare Workers static assets, uploaded by hand; source kept outside this repository; replaced by the storefront at launch (E6) | free                             |

Alternative for the database: managed Neon (ADR-008). Payments: Stripe or PayU / Przelewy24 (ADR-009). Shipping: InPost, plus an aggregator for the EU (ADR-010). Invoices: check whether Systim has an API. New-order notifications to Anastasiia via a Telegram bot.

## 8. ADRs to hold

See [adr/README.md](adr/README.md) for the list and status. ADR-001…004 come first: they gate the monorepo skeleton.

## 9. Epics

Tracked as issues with sub-issues; no dates — an epic starts when the previous one closes. Listed in delivery order; E8 was added later and runs right after E2.

1. **[E0 Foundation](https://github.com/wladimir1982/knopagift/issues/1)** — repository, board, process, ADR-001…004, monorepo skeleton, CI, Claude Code setup.
2. **[E1 Design](https://github.com/wladimir1982/knopagift/issues/2)** — moodboard, art direction, logo and mascots, tokens, Storybook.
3. **[E2 Catalog and admin](https://github.com/wladimir1982/knopagift/issues/3)** — data model, admin sign-in, product CRUD, photo and video upload, translations.
4. **[E8 Fairs](https://github.com/wladimir1982/knopagift/issues/25)** — fairs and organizers, expenses, stock taken and returned, quick sale entry at the stand, analytics, Telegram deadline reminders.
5. **[E3 Storefront](https://github.com/wladimir1982/knopagift/issues/4)** — home, catalog, product page, search, PL/EN/UK, SEO, "I want this", About.
6. **[E4 Checkout](https://github.com/wladimir1982/knopagift/issues/5)** — cart, guest checkout, payment, InPost, e-mails, order status via secure link, orders in admin, Telegram, legal pages; then optional passwordless customer accounts (order history, saved addresses, wishlist).
7. **[E5 B2B](https://github.com/wladimir1982/knopagift/issues/6)** — price-tier calculator, logo upload, quote request, PDF; company account with invoice details, quote and order history, invoices and one-click reorder of last year's logo order.
8. **[E6 Launch](https://github.com/wladimir1982/knopagift/issues/7)** — production server, domain, backups, monitoring, content, audits.
9. **[E7 Growth](https://github.com/wladimir1982/knopagift/issues/8)** — configurator, 360°/3D, AI descriptions, Allegro/Etsy sync, Systim invoices, German, reviews, newsletter.

## 10. Open questions and risks

**Questions**

- How the VAT exemption (ZW) combines with sales to consumers in other EU countries (EUR 10,000 threshold, OSS) — for the accountant before EU shipping opens.
- Does Systim offer an API for automatic invoices?
- When does selling at fairs to private individuals require a fiscal cash register (kasa fiskalna)? Fair sales in the admin are for bookkeeping and analytics only — for the accountant.
- Claude Code in IntelliJ: Claude subscription or pay-per-token API?
- Who reviews translations in languages we do not read (DE, FR, IT)?

**Risks**

| Risk                                   | Mitigation                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------------- |
| No deadlines, so the project drifts    | Small tasks, `main` always working, every epic ends with something visible      |
| Visual effects slow the site on phones | Performance budget in ADR-013, lighter fallback, Lighthouse in CI               |
| Licensed characters (e.g. Minions)     | Never listed; rule in the publishing checklist                                  |
| Public repository and secrets          | gitleaks, GitHub push protection, no real customer data in code                 |
| Uneven photo quality                   | Photo guide (E1), one Photoroom template, automatic image processing (ADR-0011) |
| Admin too complex for Anastasiia       | Test each admin screen with her on her phone before merging                     |
