import { describe, expect, it } from "vitest";
import {
  DEFAULT_LOCALE,
  LOCALES,
  MoneySchema,
  ReadinessResponseSchema,
  cacheTags,
  isLocale,
} from "./index.js";

describe("contracts", () => {
  it("accepts money as safe integer minor units", () => {
    expect(MoneySchema.parse({ amount: 4200, currency: "PLN" })).toEqual({
      amount: 4200,
      currency: "PLN",
    });
    expect(MoneySchema.parse({ amount: -500, currency: "EUR" })).toEqual({
      amount: -500,
      currency: "EUR",
    });
    expect(MoneySchema.safeParse({ amount: 42.5, currency: "PLN" }).success).toBe(false);
    expect(
      MoneySchema.safeParse({ amount: Number.MAX_SAFE_INTEGER + 1, currency: "PLN" }).success,
    ).toBe(false);
    expect(MoneySchema.safeParse({ amount: 4200, currency: "USD" }).success).toBe(false);
  });

  it("defines the launch locales with Polish as default", () => {
    expect(LOCALES).toEqual(["pl", "en", "uk"]);
    expect(DEFAULT_LOCALE).toBe("pl");
    expect(isLocale("uk")).toBe(true);
    expect(isLocale("ru")).toBe(false);
  });

  it("builds cache tags", () => {
    expect(cacheTags.product("abc")).toBe("product:abc");
    expect(cacheTags.category("angels")).toBe("category:angels");
  });

  it("allows only the two readiness states", () => {
    expect(ReadinessResponseSchema.parse({ status: "unavailable" })).toEqual({
      status: "unavailable",
    });
    expect(ReadinessResponseSchema.safeParse({ status: "down" }).success).toBe(false);
  });
});
