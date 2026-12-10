import { LOCALES } from "@knopagift/contracts";
import { describe, expect, it } from "vitest";
import { getDictionary } from "./get-dictionary";

function keyPaths(value: unknown, prefix = ""): string[] {
  if (typeof value !== "object" || value === null) return [prefix];
  return Object.entries(value)
    .flatMap(([key, child]) => keyPaths(child, prefix ? `${prefix}.${key}` : key))
    .sort();
}

describe("dictionaries", () => {
  it("define the same keys in every locale", async () => {
    const reference = keyPaths(await getDictionary("pl"));
    for (const locale of LOCALES) {
      expect(keyPaths(await getDictionary(locale)), locale).toEqual(reference);
    }
  });
});
