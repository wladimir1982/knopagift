# 0012. Styling and design system: Tailwind CSS 4, React Aria Components, tokens as CSS variables

- **Status:** Accepted
- **Date:** 2026-12-22
- **Deciders:** @wladimir1982, Claude
- **Issue:** #62

## Context

Until now both apps use placeholder styles (`apps/admin/src/styles.css`, plain markup in `apps/web`), and `packages/ui` has a single `Button`. Before the catalog screens (E2) and the storefront (E3) we need one way to style everything, so that the art direction chosen in E1 can be applied once and look the same in both apps.

What matters for KnopaGift:

- **Two apps, one design system.** `apps/web` is Next.js with React Server Components and caching by default (ADR-0002); `apps/admin` is a Vite SPA (ADR-0003). `packages/ui` serves both, so the approach must work the same in each.
- **No runtime CSS-in-JS.** Libraries that generate styles in the browser (styled-components, Emotion) do not fit Server Components and cost performance on phones.
- **Original look.** `docs/plan.md` (section 6): art direction from the craft (yarn, kraft paper, thread), no template look.
- **Phone first.** Anastasiia works from her phone; the admin will have dialogs, selects and dates (the fair calendar, E8). Accessible keyboard, touch and screen-reader behaviour is hard to build from scratch.
- **Themes.** Light and dark follow the device setting by default, and a switch lets people choose (light / dark / system), in both apps. The storefront must stay cacheable, so the theme cannot be decided on the server.
- **Fonts** must cover Polish (ą ę ł ż ś ć ń ó ź) and Ukrainian (ї є ґ і), and the shop serves EU visitors under GDPR.
- **Portfolio and consistency.** The code is written mostly by Claude Code and reviewed in PRs: one predictable way of styling keeps reviews short.

The state of the tools in December 2026: Tailwind CSS 4.3, Panda CSS 2.8, vanilla-extract 1.21; React Aria Components 1.23, Radix 1.9, Base UI 1.10; Storybook 11.1.

Concrete fonts, colours, logo and mascots are **not** decided here: they come from the E1 art direction (moodboard → 2–3 prototypes → choice). This ADR fixes the mechanics they plug into. Animation and 3D are ADR-0013.

## Options

### Styling

- **A — Tailwind CSS 4.** Utility classes; tokens defined once as CSS variables in `@theme`; fast responsive, state and theme variants. Cons: long class lists in markup; a "Tailwind look" if the default palette is kept.
- **B — CSS Modules + CSS custom properties.** Plain CSS, best readability, no dependency. Cons: every breakpoint, state and theme written by hand; more code for the same result.
- **C — Panda CSS.** Zero-runtime, typed tokens and recipes. Cons: build step and code generation, niche.
- **D — vanilla-extract.** Styles in TypeScript, typed tokens, zero-runtime. Cons: niche, extra bundler integration in Next.js and Vite.

A split (Tailwind in the storefront, CSS Modules in the admin) was considered and rejected: `packages/ui` is styled once and used by both apps, so the admin would end up with two approaches side by side.

### Primitives for interactive components

- **React Aria Components (Adobe).** Strongest accessibility; built-in internationalised dates and numbers (Polish and Ukrainian calendars, Monday-first weeks, month names); carefully handled touch. Heavier.
- **Radix.** Popular, lighter; no date components; basis of shadcn/ui.
- **Base UI (MUI team, former Radix authors).** Lighter, good touch; partial date support.

## Criteria

| Criterion                                       | Weight | A: Tailwind 4      | B: CSS Modules | C: Panda   | D: vanilla-extract |
| ----------------------------------------------- | ------ | ------------------ | -------------- | ---------- | ------------------ |
| Works with Server Components (Next.js) and Vite | high   | yes                | yes            | yes        | yes                |
| Tokens as one source (CSS variables)            | high   | yes (`@theme`)     | yes, by hand   | yes, typed | yes, typed         |
| Speed for responsive, state and theme styles    | high   | fastest            | slowest        | fast       | medium             |
| Readability of markup                           | medium | worse (long lists) | best           | good       | good               |
| Risk of a template look                         | medium | yes, unless reset  | none           | none       | none               |
| Consistent code from Claude Code                | medium | best               | good           | medium     | medium             |
| Portfolio value                                 | medium | high               | basic skill    | niche      | niche              |

## Decision

We choose **Tailwind CSS 4 everywhere, React Aria Components for interactive primitives, and design tokens as CSS variables in `packages/ui`.**

### Styling rules

1. **Tailwind CSS 4 in both apps and in `packages/ui`.** Plain CSS files are an exception for what utilities cannot express well (a complex keyframe animation, a third-party widget) and use the same CSS variables.
2. **The default Tailwind theme is switched off** (`@theme { --*: initial; }`) and only our tokens are defined. Classes such as `bg-blue-500` do not exist, so a template look is impossible by construction.
3. **Long class lists live inside `packages/ui`.** Apps use components with props (`<Button variant="primary">`), not strings of utilities; page layout may use utilities directly. Variants are defined with one small helper, chosen and justified in the first `ui` task.
4. **Class order is enforced** by the official Prettier plugin, so diffs stay readable.

### Tokens

1. Tokens live in `packages/ui` as CSS variables and are exposed to Tailwind through `@theme`; Storybook and both apps read the same file.
2. **Two layers:** primitive tokens (`--color-thread-500`, `--space-4`) and semantic tokens (`--color-surface`, `--color-text-muted`, `--color-accent`). Components use **semantic tokens only**, so a theme or a seasonal collection ("Nitka i Sosna") is a change of values, not of components.
3. Token groups: colour, typography (families, sizes, line heights), spacing, radii, shadows, z-index, motion (durations, easings; used by ADR-0013), breakpoints.
4. A test in `packages/ui` checks the WCAG contrast of every semantic text / background pair in **both** themes.

### Themes

1. **Light and dark in both apps; the default follows the device** (`prefers-color-scheme`); a switch offers light / dark / system and remembers the choice in the browser.
2. **The theme is never decided on the server**: reading a cookie would make every storefront page personal and switch off caching (ADR-0002). Instead the tokens switch with `prefers-color-scheme` when there is no explicit choice and with a `data-theme` attribute when there is one; a tiny inline script sets `data-theme` from the stored choice **before the first paint**, so there is no flash of the wrong theme. Pages stay identical for everyone and cacheable.
3. That script is static, so the future Content Security Policy allows it **by its hash, not by a nonce**: a per-request nonce would make every Next.js page dynamic.
4. `color-scheme` is set on the root so form controls and scrollbars follow the theme. Every component and every E1 design exists in both themes.

### Interactive primitives

1. **React Aria Components** for dialogs, popovers, menus, selects, comboboxes, tabs, switches, date and number fields, wrapped once in `packages/ui` and styled with Tailwind through their state data attributes (`data-pressed`, `data-focus-visible`, …).
2. Dates and numbers use the active locale (`pl`, `en`, `uk`; admin `uk`).
3. shadcn/ui is not used: it is a ready-made look, the opposite of an original one.

### Fonts

1. **Self-hosted only, never loaded from Google's servers.** Loading Google Fonts from Google's CDN sends the visitor's IP address to Google; a German court (LG München I, January 2022) ruled that a GDPR violation.
2. Font files live in `packages/ui`; the storefront loads them with `next/font/local` (preload and metric-adjusted fallbacks against layout shift), the admin with `@font-face` from the same files; both expose the same `--font-*` variables.
3. Subsets: latin, latin-ext and cyrillic, checked for **ą ę ł ż ś ć ń ó ź** and **ї є ґ і**; variable fonts where available; `font-display: swap`; **at most two families**.
4. Each font's licence is checked for commercial use and self-hosting before it is added (sources: Fontshare, Google Fonts files).

### Accessibility baseline

WCAG 2.2 AA in both themes; a visible focus indicator on every interactive element; touch targets at least 44 × 44 px; no information by colour alone; `prefers-reduced-motion` respected (details in ADR-0013); texts sized in `rem` so system font size settings work.

### Storybook

1. **Storybook 11 in `packages/ui`** (React + Vite), with the accessibility check on every story.
2. Every component has stories in both themes and with long Polish and Ukrainian texts, so wrapping and overflow are visible.
3. Publishing Storybook (for example on GitHub Pages, for the portfolio) is a later decision.

### Admin and storefront

Same tokens and components, different density: the admin is calm, practical and phone-first; the storefront is expressive, with the two or three signature moments from `docs/plan.md`.

## Consequences

- **Positive:**
  - One styling approach in every app and package; reviews and generated code stay consistent.
  - The art direction from E1 is applied once, in tokens, and appears in both apps and both themes.
  - Accessible, internationalised dialogs, selects and date fields without writing them from scratch.
  - Themes follow the device and can be switched, while storefront pages stay cached.
  - Fonts are GDPR-safe and cover Polish and Ukrainian.
- **Negative / accepted trade-offs:**
  - Long class lists inside `packages/ui` components.
  - React Aria Components add weight to client bundles; interactive parts of the storefront stay small client islands.
  - Every design and component has to work in two themes, which roughly doubles the visual design work in E1.
- **Follow-ups:**
  - E1: art direction (moodboard, prototypes, fonts, palette for both themes, logo, mascots).
  - E1 tasks: Tailwind 4 and tokens in `packages/ui` (default theme off, two token layers, contrast test); theme switch with the pre-paint script; fonts; base components on React Aria Components; Storybook 11 with the accessibility check.
  - Replace the placeholder styles in `apps/admin` and `apps/web` with `packages/ui`.
  - ADR-0013 (motion tokens, reduced motion), ADR-0016 or the hosting ADR for the Content Security Policy (script hash).
