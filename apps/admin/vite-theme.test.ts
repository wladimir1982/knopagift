import { THEME_COLORS, THEME_SCRIPT } from "@knopagift/ui";
import { expect, it } from "vitest";
import { themePlugin } from "./vite-theme";

it("adds the theme script and a toolbar colour for each system scheme to <head>", () => {
  const tags = themePlugin.transformIndexHtml();
  expect(tags.every((tag) => tag.injectTo === "head")).toBe(true);
  expect(tags).toContainEqual({ tag: "script", children: THEME_SCRIPT, injectTo: "head" });
  for (const scheme of ["light", "dark"] as const) {
    const media = `(prefers-color-scheme: ${scheme})`;
    const attrs = { name: "theme-color", media, content: THEME_COLORS[scheme] };
    expect(tags).toContainEqual({ tag: "meta", attrs, injectTo: "head" });
  }
});
