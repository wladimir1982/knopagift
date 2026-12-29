import { describe, expect, it } from "vitest";
import {
  AdminProductListQuerySchema,
  CreateCategoryRequestSchema,
  CreateCollectionRequestSchema,
  CreateProductRequestSchema,
  PriceSchema,
  StockAdjustmentRequestSchema,
  UpdateAddonGroupRequestSchema,
  UpdateCategoryRequestSchema,
} from "./index.js";

const name = { name: "Test name" };

function issuePaths(result: { error?: { issues: { path: PropertyKey[] }[] } }): string[] {
  return (result.error?.issues ?? []).map((issue) => issue.path.join("."));
}

describe("admin catalog contracts", () => {
  it("needs a Polish translation for a category, which has no draft state", () => {
    expect(CreateCategoryRequestSchema.safeParse({ translations: { pl: name } }).success).toBe(
      true,
    );
    expect(
      issuePaths(CreateCategoryRequestSchema.safeParse({ translations: { uk: name } })),
    ).toEqual(["translations.pl"]);
    const removal = { version: 1, translations: { pl: null } };
    expect(UpdateCategoryRequestSchema.safeParse(removal).success).toBe(false);
    const english = { version: 1, translations: { en: null } };
    expect(UpdateCategoryRequestSchema.safeParse(english).success).toBe(true);
  });

  it("creates a draft from one name in any locale", () => {
    const draft = { availability: "in_stock", translations: { uk: name } };
    expect(CreateProductRequestSchema.safeParse(draft).success).toBe(true);
    expect(
      issuePaths(CreateProductRequestSchema.safeParse({ ...draft, translations: {} })),
    ).toEqual(["translations"]);
  });

  it("asks for a slug only when the name cannot make one", () => {
    const emoji = { name: "🎁" };
    expect(
      issuePaths(CreateCategoryRequestSchema.safeParse({ translations: { pl: emoji } })),
    ).toEqual(["translations.pl.slug"]);
    const withSlug = { translations: { pl: { ...emoji, slug: "gift" } } };
    expect(CreateCategoryRequestSchema.safeParse(withSlug).success).toBe(true);
  });

  it("takes a small Markdown subset for a product's description and story only", () => {
    const product = (texts: object) => ({
      availability: "in_stock",
      translations: { pl: { ...name, ...texts } },
    });
    const texts = { description: "\n \n  - **a**\n  - b\n", story: "*Test*" };
    const parsed = CreateProductRequestSchema.parse(product(texts));
    expect(parsed.kind).toBe("product");
    expect(parsed.translations.pl).toMatchObject({
      description: "  - **a**\n  - b",
      story: "*Test*",
    });

    const refused = CreateProductRequestSchema.safeParse(
      product({ description: "a\n<b>b</b>", story: "# Title" }),
    );
    expect(refused.error?.issues).toMatchObject([
      {
        path: ["translations", "pl", "description"],
        params: { markdown: { reason: "html", line: 2 } },
      },
      {
        path: ["translations", "pl", "story"],
        params: { markdown: { reason: "heading", line: 1 } },
      },
    ]);
    const long = CreateProductRequestSchema.safeParse(product({ story: "a".repeat(10_001) }));
    expect(issuePaths(long)).toEqual(["translations.pl.story"]);

    const category = { translations: { pl: { ...name, description: "# Plain text" } } };
    expect(CreateCategoryRequestSchema.safeParse(category).success).toBe(true);
  });

  it("limits an add-on group to at least one choice and one unit", () => {
    expect(UpdateAddonGroupRequestSchema.safeParse({ version: 1, maxChoices: 3 }).success).toBe(
      true,
    );
    const zero = { version: 1, maxChoices: 0, maxQuantity: 0 };
    expect(issuePaths(UpdateAddonGroupRequestSchema.safeParse(zero))).toEqual([
      "maxChoices",
      "maxQuantity",
    ]);
  });

  it("rejects a price of zero: not set yet is null", () => {
    expect(PriceSchema.safeParse({ amount: 1, currency: "PLN" }).success).toBe(true);
    expect(PriceSchema.safeParse({ amount: 0, currency: "PLN" }).success).toBe(false);
  });

  it("rejects a collection that ends before it starts", () => {
    const collection = {
      translations: { pl: name },
      activeFrom: "2026-12-24T00:00:00Z",
      activeTo: "2026-12-01T00:00:00Z",
    };
    expect(issuePaths(CreateCollectionRequestSchema.safeParse(collection))).toEqual(["activeTo"]);
  });

  it("needs a non-zero delta and a note for a stock adjustment", () => {
    expect(StockAdjustmentRequestSchema.safeParse({ delta: -2, note: "Recount" }).success).toBe(
      true,
    );
    expect(StockAdjustmentRequestSchema.safeParse({ delta: 0, note: "Recount" }).success).toBe(
      false,
    );
    expect(StockAdjustmentRequestSchema.safeParse({ delta: 1, note: " " }).success).toBe(false);
  });

  it("composes letters and refuses NUL characters and impossible dates", () => {
    const decomposed = { translations: { pl: { name: "Зайчик".normalize("NFD") } } };
    expect(CreateCategoryRequestSchema.parse(decomposed).translations.pl.name).toBe("Зайчик");
    expect(AdminProductListQuerySchema.parse({ search: "й".normalize("NFD") }).search).toBe("й");

    expect(AdminProductListQuerySchema.safeParse({ search: "a\0b" }).success).toBe(false);
    expect(StockAdjustmentRequestSchema.safeParse({ delta: 1, note: "a\0b" }).success).toBe(false);
    for (const activeFrom of ["0000-01-01T00:00:00Z", "2100-01-01T00:00:00Z"]) {
      const collection = { translations: { pl: name }, activeFrom };
      expect(issuePaths(CreateCollectionRequestSchema.safeParse(collection))).toEqual([
        "activeFrom",
      ]);
    }
  });

  it("reads the list query from text, with the default page size", () => {
    expect(AdminProductListQuerySchema.parse({})).toEqual({ page: 1, limit: 24 });
    expect(AdminProductListQuerySchema.parse({ page: "2", limit: "50" })).toEqual({
      page: 2,
      limit: 50,
    });
    expect(AdminProductListQuerySchema.safeParse({ page: "0" }).success).toBe(false);
    expect(AdminProductListQuerySchema.safeParse({ limit: "101" }).success).toBe(false);
  });
});
