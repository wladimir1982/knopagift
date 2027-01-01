import {
  ACCESSORY_AVAILABILITIES,
  AVAILABILITIES,
  AdminProductListQuerySchema,
} from "@knopagift/contracts";
import { describe, expect, it } from "vitest";
import { MAX_SEARCH_LENGTH, countFilters, productListSearch } from "./list-search";

const category = "0198c5a0-0000-7000-8000-0000000000c1";

describe("productListSearch", () => {
  it("keeps what the list understands", () => {
    const search = {
      kind: "accessory",
      search: "ліжечко",
      status: "archived",
      category,
      availability: "in_stock",
      page: 3,
    };
    expect(productListSearch(search)).toEqual(search);
  });

  it("overwrites everything else with undefined", () => {
    const nothing = {
      kind: undefined,
      search: undefined,
      status: undefined,
      category: undefined,
      availability: undefined,
      page: undefined,
    };
    const wrong = {
      kind: "toy",
      search: { a: 1 },
      status: "sold",
      category: "1",
      availability: "toString",
      page: -1,
    };
    // toStrictEqual: the router needs the keys to be there.
    expect(productListSearch(wrong)).toStrictEqual(nothing);
    expect(productListSearch({ kind: "product", search: "  ", page: 1 })).toStrictEqual(nothing);
    expect(productListSearch({ page: 1.5 })).toStrictEqual(nothing);
  });

  it("drops an availability that accessories cannot have", () => {
    const kept = (kind: string) =>
      AVAILABILITIES.filter(
        (availability) => productListSearch({ kind, availability }).availability === availability,
      );
    expect(kept("accessory")).toEqual(ACCESSORY_AVAILABILITIES);
    expect(kept("product")).toEqual(AVAILABILITIES);
  });

  it("reads a number as text and cuts what the API would refuse", () => {
    expect(productListSearch({ search: 100 }).search).toBe("100");
    expect(productListSearch({ search: "а".repeat(200) }).search).toHaveLength(MAX_SEARCH_LENGTH);
    const accepts = (length: number) =>
      AdminProductListQuerySchema.safeParse({ search: "а".repeat(length) }).success;
    expect([accepts(MAX_SEARCH_LENGTH), accepts(MAX_SEARCH_LENGTH + 1)]).toEqual([true, false]);
  });
});

describe("countFilters", () => {
  it("counts the filters behind the button only", () => {
    expect(countFilters({ kind: "accessory", search: "кіт", page: 2 })).toBe(0);
    expect(countFilters({ status: "draft", category })).toBe(2);
  });
});
