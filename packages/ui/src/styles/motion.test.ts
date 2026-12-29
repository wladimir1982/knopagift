// @vitest-environment node
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { compileStyles, themeTokens } from "../testing/compiled-styles.js";

it("has no motion when the system asks for less", async () => {
  const { light } = await themeTokens();
  const reduced = (await compileStyles()).split("@media (prefers-reduced-motion: reduce)")[1] ?? "";
  const durations = [...light.keys()].filter((name) => name.startsWith("--transition-duration-"));
  expect(durations).not.toHaveLength(0);
  for (const name of durations) expect(reduced).toContain(`${name}: 0ms;`);
});

it("takes every duration in the components from those tokens", async () => {
  const src = join(import.meta.dirname, "..");
  const files = (await readdir(src)).filter((name) => name.endsWith(".tsx"));
  expect(files).toContain("button.tsx");
  for (const file of files.filter((name) => !/\.(test|stories)\./.test(name))) {
    const source = await readFile(join(src, file), "utf8");
    const own = source.match(/\b(duration-(?!fast\b|normal\b)|animate-|delay-|transition-\[)\S*/g);
    expect(own, file).toBeNull();
  }
});
