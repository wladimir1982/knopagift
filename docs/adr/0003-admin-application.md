# 0003. Admin application: separate Vite + React SPA, installable as a PWA

- **Status:** Accepted
- **Date:** 2026-12-08
- **Deciders:** @wladimir1982, Claude
- **Issue:** #13

## Context

The admin is used mainly by Anastasiia, mostly from her phone: taking photos and short videos of products, adding and editing products, reviewing translations, handling orders, and (later) recording craft-fair sales. The interface is in Ukrainian. It needs no SEO, but it must be fast on a small screen, safe, and must not lose work when the mobile connection drops.

The storefront (ADR-0002) is a cached, SEO-first Next.js app. The question is whether the admin lives inside it or next to it.

## Options

### Option A — separate Vite + React SPA (`apps/admin`), installable as a PWA

- **Pros:** full isolation from the public storefront (separate code, deploy and origin; admin code is never shipped to customers); a natural fit for highly interactive forms; PWA support is straightforward; served as static files; showcases SPA architecture next to an SSR storefront.
- **Cons:** one more app in the monorepo; authentication must work across subdomains.

### Option B — `/admin` route group inside the Next.js storefront

- **Pros:** one app to deploy; shared code without packages.
- **Cons:** admin and storefront share a deploy and a failure domain; mixes the storefront's caching model with an interactive back office; admin code ships from the public origin; PWA is harder.

### Option C — admin framework (React Admin, Refine)

- **Pros:** fastest start for CRUD screens.
- **Cons:** generic table-and-form UX that is hard to make phone-first; constraints appear later; little portfolio value.

## Criteria

| Criterion                                      | Weight | A: Vite SPA  | B: Next.js route | C: Framework    |
| ---------------------------------------------- | ------ | ------------ | ---------------- | --------------- |
| Phone-first UX, full control                   | high   | yes          | yes              | limited         |
| Isolation from the public storefront           | high   | full         | none             | full            |
| PWA: installable, resilient to bad connections | high   | natural      | harder           | possible        |
| Operational cost                               | medium | static files | shared with web  | static files    |
| Implementation effort                          | medium | medium       | lower            | lowest at start |
| Portfolio value                                | medium | high         | medium           | low             |

## Decision

We build the admin as a **separate Vite + React SPA in `apps/admin`, installable as a PWA**, served from its own subdomain (`admin.<domain>`).

### Stack

- **Routing:** TanStack Router with type-safe route and search parameters (filters live in the URL).
- **Server state:** TanStack Query with the generated API client (ADR-0004); optimistic updates where safe.
- **Forms:** React Hook Form + Zod; validation schemas are shared with the API.
- **UI:** components and tokens from `packages/ui`; mobile-first layouts.
- **Strings:** Ukrainian, kept in a translation file rather than in components, so another language can be added without refactoring.
- **PWA:** `vite-plugin-pwa` (Workbox): installable, app shell cached.

### Offline behaviour: protect drafts

- Writes require a connection. When offline, the app says so clearly and disables saving.
- Every form autosaves its draft to IndexedDB as the user types. After a lost connection, a reload or a closed tab, the draft is restored and can be submitted once the connection is back, after the user confirms.
- No background queue of offline changes: conflict handling and queued large media are not worth the complexity at our scale.

### Media from the phone

- **Photos and videos** are captured or picked from the phone (`<input type="file" accept="image/*,video/*" capture>`).
- **Photos** are resized and compressed in the browser before upload, to save mobile data.
- **Uploads go directly to object storage** (Cloudflare R2) through short-lived signed URLs issued by the API; large files (video) use multipart, resumable upload.
- **Server-side processing** (image variants; video transcoding and poster frames) and limits (duration, size) are decided in ADR-0011.

### Sign-in

- Cookie-based session shared across the `<domain>` subdomains so the admin can call `api.<domain>`; details in ADR-0006.

### Testing

- Playwright at a phone viewport covers the core flow: "add a product with photos and a video".

## Consequences

- **Positive:**
  - The public storefront never ships admin code; admin outages cannot take the shop down and vice versa.
  - Typed end to end: routes, forms and API client share types and Zod schemas.
  - Anastasiia can install the admin on her phone's home screen; typed work survives connection drops.
- **Negative / accepted trade-offs:**
  - A second frontend app to build and deploy (static hosting keeps the cost near zero).
  - Cross-subdomain authentication needs care: cookie domain, `SameSite`, CSRF protection (ADR-0006).
  - No offline queue: saving needs a connection.
- **Follow-ups:**
  - #15 Skeleton: `apps/admin` with Vite, TanStack Router, TanStack Query, PWA plugin.
  - ADR-0006: cross-subdomain session and CSRF.
  - ADR-0011: image variants, video transcoding, upload limits, resumable uploads.
  - E2: draft autosave in IndexedDB as a shared form hook.
