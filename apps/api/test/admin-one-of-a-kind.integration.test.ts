// One of a kind (#59): one live variant with a stock of 0 or 1, against a real PostgreSQL 18.
import type { AdminProduct } from "@knopagift/contracts";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { productVariants, products, stockMovements } from "../src/db/schema";
import { CatalogApi, uniqueName, variantId, variantPath } from "./support/catalog-api";

const PRICE = { amount: 100, currency: "PLN" };
const CODE = "one_of_a_kind_limit";

let api: CatalogApi;

beforeAll(async () => {
  api = await CatalogApi.start();
});

afterAll(async () => {
  await api.stop();
});

function oneOfAKind(): Promise<AdminProduct> {
  return api.completeDraft({ availability: "one_of_a_kind" });
}

/** Expects exactly one request to succeed and every other one to be refused by the rule. */
function expectOneWinner(results: PromiseSettledResult<unknown>[]): void {
  const refused = results.filter((result) => result.status === "rejected");
  expect(refused).toHaveLength(results.length - 1);
  // The error of CatalogApi.send contains the answer.
  for (const { reason } of refused) expect(String(reason)).toContain(CODE);
}

function get(product: AdminProduct): Promise<AdminProduct> {
  return api.send("get", `/products/${product.id}`, 200);
}

it("creates a product with one variant only", async () => {
  expect((await oneOfAKind()).variants).toMatchObject([{ stock: 0 }]);
  const before = await api.db.$count(products);
  const problem = await api.refuse("post", "/products", 422, CODE, {
    availability: "one_of_a_kind",
    translations: { pl: { name: uniqueName("Test product") } },
    variants: [{ price: PRICE }, { price: PRICE }],
  });
  expect(problem.fields).toEqual(["variants"]);
  expect(await api.db.$count(products)).toBe(before);
});

it("refuses a second variant", async () => {
  const product = await oneOfAKind();
  const path = `/products/${product.id}/variants`;
  const problem = await api.refuse("post", path, 422, CODE, { version: 1, price: PRICE });
  expect(problem.fields).toEqual(["variants"]);
  expect(await get(product)).toEqual(product);
});

it("takes one unit at most, and can sell it and get it back", async () => {
  const product = await oneOfAKind();
  const path = `${variantPath(product)}/stock-adjustments`;
  const field = `variants.${variantId(product)}.stock`;
  const tooMany = await api.refuse("post", path, 422, CODE, { delta: 2, note: "Test" });
  expect(tooMany.fields).toEqual([field]);
  await api.adjust(product, 1);
  await api.refuse("post", path, 422, CODE, { delta: 1, note: "Test" });
  await api.adjust(product, -1);
  await api.refuse("post", path, 409, "not_enough_stock", { delta: -1, note: "Test" });
  await api.adjust(product, 1);
  expect((await get(product)).variants[0]?.stock).toBe(1);
});

it("lets only one of many simultaneous adjustments add the unit", async () => {
  const product = await oneOfAKind();
  const results = await Promise.allSettled(Array.from({ length: 8 }, () => api.adjust(product, 1)));
  expectOneWinner(results);
  expect((await get(product)).variants[0]?.stock).toBe(1);
  const id = variantId(product);
  expect(await api.db.$count(stockMovements, eq(stockMovements.variantId, id))).toBe(1);
});

it("refuses the switch until everything listed is fixed", async () => {
  const product = await api.completeDraft({ variants: [{ price: PRICE }, { price: PRICE }] });
  await api.adjust(product, 3, 0);
  await api.adjust(product, 1, 1);
  const path = `/products/${product.id}`;
  const change = { version: 1, availability: "one_of_a_kind" };
  const problem = await api.refuse("patch", path, 422, CODE, change);
  expect(problem.fields).toEqual(["variants", `variants.${variantId(product)}.stock`]);
  expect((await get(product)).availability).toBe("in_stock");

  const single = await api.send<AdminProduct>(
    "delete",
    `${variantPath(product, 1)}?version=1`,
    200,
  );
  const stillTooMany = await api.refuse("patch", path, 422, CODE, { ...change, version: 2 });
  expect(stillTooMany.fields).toEqual([`variants.${variantId(single)}.stock`]);

  await api.adjust(single, -2);
  // The archived variant does not count.
  const switched = await api.send<AdminProduct>("patch", path, 200, { ...change, version: 2 });
  expect(switched).toMatchObject({ availability: "one_of_a_kind", variants: [{ stock: 1 }] });
});

it("also refuses the switch from an availability without stock when there are two variants", async () => {
  const product = await api.completeDraft({
    availability: "on_request",
    variants: [{ price: PRICE }, { price: PRICE }],
  });
  const path = `/products/${product.id}`;
  const change = { version: 1, availability: "one_of_a_kind" };
  expect((await api.refuse("patch", path, 422, CODE, change)).fields).toEqual(["variants"]);
  // Nothing was changed on the way: the stock is still not tracked.
  expect(await get(product)).toEqual(product);
});

it("keeps the rule when an adjustment and the switch run at the same time", async () => {
  const product = await api.completeDraft();
  await api.adjust(product, 1);
  const results = await Promise.allSettled([
    api.adjust(product, 1),
    api.send("patch", `/products/${product.id}`, 200, {
      version: 1,
      availability: "one_of_a_kind",
    }),
  ]);
  expectOneWinner(results);
  const after = await get(product);
  expect([after.availability, after.variants[0]?.stock]).toEqual(
    after.availability === "one_of_a_kind" ? ["one_of_a_kind", 1] : ["in_stock", 2],
  );
});

it("can always be fixed when older data breaks the rule", async () => {
  const product = await api.completeDraft({ variants: [{ price: PRICE }, { price: PRICE }] });
  await api.adjust(product, 3);
  // The API never allows this state, so the test makes it in the database.
  await api.db
    .update(products)
    .set({ availability: "one_of_a_kind" })
    .where(eq(products.id, product.id));
  await api.adjust(product, -1);
  await api.refuse("patch", `/products/${product.id}`, 422, CODE, { version: 1 });
  await api.send("delete", `${variantPath(product)}?version=1`, 200);
  await api.send("patch", `/products/${product.id}`, 200, { version: 2 });
  const [archived] = await api.db
    .select({ stock: productVariants.stock })
    .from(productVariants)
    .where(eq(productVariants.id, variantId(product)));
  expect(archived?.stock).toBe(0);
});
