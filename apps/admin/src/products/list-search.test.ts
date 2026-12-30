import { describe, expect, it } from "vitest";
import { countFilters, productListSearch } from "./list-search";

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

  it("reads a number as text and cuts what the API would refuse", () => {
    expect(productListSearch({ search: 100 }).search).toBe("100");
    expect(productListSearch({ search: "а".repeat(200) }).search).toHaveLength(100);
  });
});

describe("countFilters", () => {
  it("counts the filters behind the button only", () => {
    expect(countFilters({ kind: "accessory", search: "кіт", page: 2 })).toBe(0);
    expect(countFilters({ status: "draft", category })).toBe(2);
  });
});
