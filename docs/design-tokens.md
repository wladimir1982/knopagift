# Design tokens, components, themes and fonts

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

`ThemeSwitch` is the one interactive component with **native radio buttons instead of React Aria**, an exception from ADR-0012: it is on every storefront page, and React Aria would then be in the JavaScript of all of them. Native radio buttons already work with a keyboard, touch and screen readers.

## Components and Storybook

`packages/ui` wraps each React Aria component once. The apps import only from `@knopagift/ui`, never from `react-aria-components`.

- **No `className`:** the look is chosen by props such as `variant` and `tone`. Inside the package variants are written with `cva`; an app adds only the space around a component.
- **A link that looks like a button** takes `className={buttonLook({ variant })}`. The admin's error page uses it for a native button too: that page is part of the start-up JavaScript and must work when another file does not load.
- **Texts are props**, from the translation files of the app (also the text of `AiLabel`). React Aria's own texts, numbers and dates follow `I18nProvider`; an app that uses the components renders it once, with the language of the page.
- **Fields** share `label`, `hint` and `error`, and are controlled: `value` and `onChange(value)` (`isSelected` for `Checkbox` and `Switch`). With React Hook Form use `useController`, not `register`. React Aria says `isDisabled`, so pass `field.disabled` to it when a form can be disabled. `requiredText="…"` makes a field required: an asterisk for the eyes, the text for screen readers. Explain the asterisk once at the top of the form. The form validates; the browser's own messages are off.
- **A running action** is `<Button isPending>`: the button does nothing but keeps the focus, and `pendingText` tells screen readers that it is working.
- **Toasts:** `showToast({ text })` anywhere, `<Toasts />` once in the app. React Aria still exports its toast as `UNSTABLE_*`, so only `toast.tsx` may use it; a test checks that.

`pnpm storybook` opens every component; the toolbar switches the theme and the language. Each component has stories with long Polish and Ukrainian texts (`src/testing/story-texts.ts`), and overlays have stories in which they are open.

`pnpm test:stories` opens every story in Chromium at the width of a phone, once in each theme, and fails for an axe violation, a touch target below 44 × 44 px or a page that scrolls sideways. CI runs it. The first time, install the browser:

```bash
pnpm --filter @knopagift/ui exec playwright install --only-shell chromium
```

## Adding a font (E1)

Until the font files exist, both families are the system's. At most two families, self-hosted; check the licence and the letters **ą ę ł ż ś ć ń ó ź** and **ї є ґ і** first (ADR-0012).

Components use `font-body` (the default) and `font-heading`. Each token takes the family from a variable that the app sets: `--font-body-file` and `--font-heading-file`.

1. Put the `woff2` files (variable, subsets latin, latin-ext and cyrillic) in `packages/ui/src/fonts/`.
2. **Storefront:** load the file with `next/font/local`. Its `src` accepts only a path relative to the calling file, so font files are the one exception to "no paths into another package": `../../../../../packages/ui/src/fonts/<file>` from `app/[locale]/layout.tsx`. Set `variable: "--font-body-file"` and `display: "swap"`, and put the returned `variable` class on `<html>`.
3. **Admin:** in `src/styles.css`, add the file to the `exports` of `packages/ui`, declare `@font-face` with it and `font-display: swap`, and set `:root { --font-body-file: "<family>"; }`.
