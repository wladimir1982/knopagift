import { THEME_SCRIPT } from "@knopagift/ui";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ThemeScript } from "./theme-script";

it("is a plain inline script in the HTML from the server", () => {
  expect(renderToStaticMarkup(<ThemeScript />)).toBe(`<script>${THEME_SCRIPT}</script>`);
});
