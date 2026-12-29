import { THEME_COLORS, THEME_SCRIPT } from "@knopagift/ui";
import type { Plugin } from "vite";

/** Adds the theme script and the toolbar colours to index.html, from the values in packages/ui. */
export const themePlugin = {
  name: "knopagift:theme",
  transformIndexHtml: () => [
    ...(["light", "dark"] as const).map((scheme) => ({
      tag: "meta",
      attrs: {
        name: "theme-color",
        media: `(prefers-color-scheme: ${scheme})`,
        content: THEME_COLORS[scheme],
      },
      injectTo: "head" as const,
    })),
    { tag: "script", children: THEME_SCRIPT, injectTo: "head" },
  ],
} satisfies Plugin;
