import { describe, expect, it } from "vitest";
import { matchAcceptLanguage, resolveLocale } from "./resolve-locale";

describe("resolveLocale", () => {
  it("prefers a valid cookie over Accept-Language", () => {
    expect(resolveLocale({ cookie: "uk", acceptLanguage: "en-GB,en;q=0.9" })).toBe("uk");
  });

  it("ignores an unsupported cookie value", () => {
    expect(resolveLocale({ cookie: "de", acceptLanguage: "en-GB,en;q=0.9" })).toBe("en");
  });

  it("uses Accept-Language when there is no cookie", () => {
    expect(resolveLocale({ acceptLanguage: "uk-UA,uk;q=0.9,en;q=0.8" })).toBe("uk");
  });

  it("falls back to Polish", () => {
    expect(resolveLocale({})).toBe("pl");
    expect(resolveLocale({ acceptLanguage: "de-DE,fr;q=0.8" })).toBe("pl");
    expect(resolveLocale({ cookie: "", acceptLanguage: "" })).toBe("pl");
  });
});

describe("matchAcceptLanguage", () => {
  it("honours quality values over header order", () => {
    expect(matchAcceptLanguage("en;q=0.5, uk;q=0.9")).toBe("uk");
  });

  it("keeps header order for equal quality", () => {
    expect(matchAcceptLanguage("en, pl")).toBe("en");
  });

  it("skips unsupported languages, q=0 and wildcards", () => {
    expect(matchAcceptLanguage("de-DE, *, en;q=0, pl;q=0.1")).toBe("pl");
  });

  it("returns undefined for an empty or unusable header", () => {
    expect(matchAcceptLanguage(null)).toBeUndefined();
    expect(matchAcceptLanguage("de, fr;q=abc")).toBeUndefined();
  });
});
