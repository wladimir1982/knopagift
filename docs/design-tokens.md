# Design tokens, themes and fonts

How the design system's styles work in code. The decision and its reasons: [ADR-0012](adr/0012-styling-and-design-system.md).

**The values are provisional** until the E1 art direction: neutral greys, one accent, system fonts. The names are meant to stay.

## Files

| File in `packages/ui/src` | What it holds                                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------- |
| `styles/index.css`        | The stylesheet both apps import once: `@import "@knopagift/ui/styles.css";`                   |
| `styles/primitives.css`   | Primitive tokens: raw values (`--color-neutral-500`, `--space-4`). No Tailwind classes exist. |
| `styles/theme.css`        | Semantic tokens (`--color-surface`), their dark values and the `dark` rule                    |
| `styles/base.css`         | Defaults of plain elements: headings, paragraphs, links, the focus indicator                  |
| `theme.ts`                | The theme choice, the script for `<head>` and the browser toolbar colours                     |

## Using tokens

- The default Tailwind theme is off: only our tokens have classes, so `bg-blue-500` or `p-5` produce nothing.
- Use **semantic** tokens: `bg-surface`, `text-text-muted`, `border-border-strong`, `p-4`, `min-h-target` (44 px), `rounded-control`, `z-overlay`, `duration-fast`.
- `border` is decorative; the outline of a control is `border-strong`, which has the contrast WCAG asks for.
- Colours change with the theme by themselves. `dark:` classes exist and follow the same rule, but a component should rarely need them.
- Prettier sorts the classes in `className`, not those in constants. There, an unknown class is moved to the front of the list: a sign of a typing error.

## Changing or adding a token

1. Put the raw value in `primitives.css` and refer to it from `theme.css`. A colour also needs its dark value in the `@variant dark` block.
2. Add a new colour to the pairs in `styles/tokens.test.ts`. The test fails for a colour without a pair, for contrast below WCAG AA in either theme, and for a colour without a dark value.
3. When `surface` changes, change `THEME_COLORS` in `theme.ts` too; a test compares them.

## Themes

The system's scheme decides until a person chooses light or dark in `ThemeSwitch`. The choice is stored in `localStorage` (`knopagift-theme`), separately for each app because they have different origins, and set as `data-theme` on `<html>`.

`THEME_SCRIPT` applies a stored choice before the first paint. Both apps have it inline in `<head>`: `ThemeScript` in the storefront, a small Vite plugin in the admin (`vite-theme.ts`). The server never knows the theme, so storefront pages stay static (ADR-0002). The text of the script is fixed, so a Content Security Policy can allow it by its hash; the hash changes when the script or a `surface` colour does.

## Adding a font (E1)

Until the font files exist, both families are the system's. At most two families, self-hosted; check the licence and the letters **ą ę ł ż ś ć ń ó ź** and **ї є ґ і** first (ADR-0012).

Components use `font-body` (the default) and `font-heading`. Each token takes the family from a variable that the app sets: `--font-body-file` and `--font-heading-file`.

1. Put the `woff2` files (variable, subsets latin, latin-ext and cyrillic) in `packages/ui/src/fonts/`.
2. **Storefront:** load the file with `next/font/local`. Its `src` accepts only a path relative to the calling file, so font files are the one exception to "no paths into another package": `../../../../../packages/ui/src/fonts/<file>` from `app/[locale]/layout.tsx`. Set `variable: "--font-body-file"` and `display: "swap"`, and put the returned `variable` class on `<html>`.
3. **Admin:** in `src/styles.css`, add the file to the `exports` of `packages/ui`, declare `@font-face` with it and `font-display: swap`, and set `:root { --font-body-file: "<family>"; }`.
