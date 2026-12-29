import { describe, expect, it } from "vitest";
import {
  AvailabilitySchema,
  DEFAULT_LOCALE,
  LOCALES,
  MoneySchema,
  ProductKindSchema,
  ProductStatusSchema,
  ReadinessResponseSchema,
  StockMovementReasonSchema,
  cacheTags,
  isAccessoryAvailability,
  isLocale,
  tracksStock,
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

  it("sells an accessory from stock or made to order only", () => {
    expect(AvailabilitySchema.options.filter(isAccessoryAvailability)).toEqual([
      "in_stock",
      "made_to_order",
    ]);
  });

  it("defines the catalog enums", () => {
    expect(ProductStatusSchema.options).toEqual(["draft", "published", "hidden", "archived"]);
    expect(ProductKindSchema.options).toEqual(["product", "accessory"]);
    expect(AvailabilitySchema.options).toEqual([
      "in_stock",
      "one_of_a_kind",
      "made_to_order",
      "on_request",
    ]);
    expect(StockMovementReasonSchema.safeParse("fair_sold").success).toBe(true);
    expect(StockMovementReasonSchema.safeParse("theft").success).toBe(false);
  });

  it("tracks stock only for in_stock and one_of_a_kind", () => {
    expect(tracksStock("in_stock")).toBe(true);
    expect(tracksStock("one_of_a_kind")).toBe(true);
    expect(tracksStock("made_to_order")).toBe(false);
    expect(tracksStock("on_request")).toBe(false);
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
