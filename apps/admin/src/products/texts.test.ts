import { describe, expect, it } from "vitest";
import { priceText, productName, stockText } from "./texts";

const variant = (
  price: { amount: number; currency: "PLN" | "EUR" } | null,
  stock: number | null = 0,
) => ({ id: "test", sku: null, price, stock, labels: {} });
const pln = (amount: number) => variant({ amount, currency: "PLN" });
/** `Intl` separates the number and the currency with a no-break space. */
const plain = (text: string) => text.replace(/\s/g, " ");

describe("productName", () => {
  it("prefers Ukrainian, then Polish, then English, and says which it is", () => {
    expect(productName({ uk: "Тест", pl: "Test PL" })).toEqual({ text: "Тест", locale: "uk" });
    expect(productName({ pl: "Test PL", en: "Test EN" })).toEqual({
      text: "Test PL",
      locale: "pl",
    });
    expect(productName({ en: "Test EN" })).toEqual({ text: "Test EN", locale: "en" });
  });
});

describe("priceText", () => {
  it("shows one price, or the lowest one with «від»", () => {
    expect(plain(priceText([pln(4200)]))).toMatch(/^42,00 (zł|PLN)$/);
    expect(plain(priceText([pln(4200), pln(4200)]))).toMatch(/^42,00/);
    expect(plain(priceText([pln(4200), pln(3950)]))).toMatch(/^від 39,50/);
  });

  it("leaves out variants without a price and never compares currencies", () => {
    expect(priceText([variant(null)])).toBe("Ціну не вказано");
    expect(plain(priceText([variant(null), pln(4200)]))).toMatch(/^42,00/);
    const mixed = [pln(4200), variant({ amount: 1000, currency: "EUR" })];
    expect(plain(priceText(mixed))).toMatch(/^від 42,00/);
  });
});

describe("stockText", () => {
  it("adds up the stock of the variants", () => {
    const variants = [variant(null, 2), variant(null, 3)];
    expect(stockText({ availability: "in_stock", variants })).toBe("На складі: 5");
    expect(stockText({ availability: "in_stock", variants: [variant(null, 0)] })).toBe(
      "Немає на складі",
    );
    expect(stockText({ availability: "one_of_a_kind", variants: [variant(null, 1)] })).toBe(
      "Єдиний екземпляр · На складі: 1",
    );
  });

  it("names the availability when stock is not tracked", () => {
    const variants = [variant(null, null)];
    expect(stockText({ availability: "made_to_order", variants })).toBe("Під замовлення");
    expect(stockText({ availability: "on_request", variants })).toBe("За запитом");
  });
});
