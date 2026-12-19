// Variants and stock adjustments in the admin API (#54) against a real PostgreSQL 18.
import type { AdminProduct, StockAdjustmentResponse } from "@knopagift/contracts";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decrementStock } from "../src/catalog/stock.repository";
import { productVariants, stockMovements } from "../src/db/schema";
import { CatalogApi, UNKNOWN_ID, variantId, variantPath } from "./support/catalog-api";

const PRICE = { amount: 100, currency: "PLN" };

let api: CatalogApi;

beforeAll(async () => {
  api = await CatalogApi.start();
});

afterAll(async () => {
  await api.stop();
});

function withVariants(count: number): Promise<AdminProduct> {
  return api.completeDraft({
    variants: Array.from({ length: count }, (_, index) => ({
      price: PRICE,
      labels: { pl: `Test variant ${index + 1}` },
    })),
  });
}

async function rowOf(id: string) {
  const [row] = await api.db.select().from(productVariants).where(eq(productVariants.id, id));
  return row;
}

async function movementsOf(id: string) {
  return api.db
    .select()
    .from(stockMovements)
    .where(eq(stockMovements.variantId, id))
    .orderBy(stockMovements.createdAt, stockMovements.id);
}

describe("variants", () => {
  it("are added at the end and changed field by field", async () => {
    const product = await withVariants(1);
    const path = `/products/${product.id}/variants`;
    const added = await api.send<AdminProduct>("post", path, 201, {
      version: 1,
      sku: "TEST-ADD",
      price: PRICE,
      labels: { pl: "Test nowy", uk: "Тест новий" },
    });
    expect(added.version).toBe(2);
    expect(added.variants[1]).toMatchObject({ sku: "TEST-ADD", price: PRICE, stock: 0 });

    const changed = await api.send<AdminProduct>("patch", variantPath(added, 1), 200, {
      version: 2,
      price: { amount: 250, currency: "EUR" },
      labels: { uk: null, en: "Test new" },
    });
    expect(changed.variants[1]).toEqual({
      ...added.variants[1],
      price: { amount: 250, currency: "EUR" },
      labels: { pl: "Test nowy", en: "Test new" },
    });
    const cleared = await api.send<AdminProduct>("patch", variantPath(changed, 1), 200, {
      version: 3,
      sku: "",
      price: null,
    });
    expect(cleared.variants[1]).toMatchObject({ sku: null, price: null });
  });

  it("refuse a stale version, an unknown variant and one of another product", async () => {
    const product = await withVariants(2);
    const other = await withVariants(1);
    const path = `/products/${product.id}/variants`;
    await api.send("patch", variantPath(product), 200, { version: 1, sku: "TEST-FIRST" });
    const stale = { version: 1 };
    await api.refuse("post", path, 409, "stale_version", stale);
    await api.refuse("patch", variantPath(product), 409, "stale_version", stale);
    await api.refuse("delete", `${variantPath(product)}?version=1`, 409, "stale_version");
    await api.refuse("put", `${path}/order`, 409, "stale_version", {
      version: 1,
      ids: product.variants.map((variant) => variant.id),
    });
    for (const id of [UNKNOWN_ID, variantId(other)]) {
      await api.refuse("patch", `${path}/${id}`, 404, "not_found", { version: 2 });
      await api.refuse("delete", `${path}/${id}?version=2`, 404, "not_found");
      await api.refuse("post", `${path}/${id}/stock-adjustments`, 404, "not_found", {
        delta: 1,
        note: "Test",
      });
    }
  });

  it("refuse a SKU another live variant has", async () => {
    const product = await api.completeDraft({ variants: [{ sku: "TEST-TAKEN" }, {}] });
    const problem = await api.refuse("patch", variantPath(product, 1), 409, "sku_taken", {
      version: 1,
      sku: "TEST-TAKEN",
    });
    expect(problem.fields).toEqual(["sku"]);
  });

  it("are reordered from a complete list only", async () => {
    const product = await withVariants(3);
    const path = `/products/${product.id}/variants/order`;
    const reversed = product.variants.map((variant) => variant.id).reverse();
    const changed = await api.send<AdminProduct>("put", path, 200, { version: 1, ids: reversed });
    expect(changed.variants.map((variant) => variant.id)).toEqual(reversed);
    await api.refuse("put", path, 409, "order_outdated", { version: 2, ids: reversed.slice(1) });
  });
});

describe("removing a variant", () => {
  it("deletes one without stock history, after a recent passkey confirmation", async () => {
    const product = await withVariants(2);
    const path = `${variantPath(product)}?version=1`;
    await api.withoutStepUp(() => api.refuse("delete", path, 403, "step_up_required"));
    const changed = await api.send<AdminProduct>("delete", path, 200);
    expect(changed.variants).toEqual([product.variants[1]]);
    expect(changed.version).toBe(2);
    expect(await rowOf(variantId(product))).toBeUndefined();
  });

  it("archives one with stock history, writes its stock off, hides it and frees its SKU", async () => {
    const product = await api.completeDraft({
      variants: [{ sku: "TEST-ARCHIVED", price: PRICE }, { price: PRICE }],
    });
    await api.adjust(product, 2);
    const archived = variantId(product);
    const changed = await api.send<AdminProduct>(
      "delete",
      `${variantPath(product)}?version=1`,
      200,
    );
    expect(changed.variants.map((variant) => variant.id)).toEqual([variantId(product, 1)]);
    expect(await rowOf(archived)).toMatchObject({ stock: 0 });
    expect((await rowOf(archived))?.archivedAt).toBeInstanceOf(Date);
    expect(await movementsOf(archived)).toMatchObject([
      { delta: 2, reason: "adjustment" },
      { delta: -2, reason: "variant_archived", note: null, createdBy: api.admin.adminId },
    ]);

    const list = await api.send<{ items: AdminProduct[] }>(
      "get",
      `/products?categoryId=${product.categoryId}`,
      200,
    );
    expect(list.items[0]?.variants).toHaveLength(1);
    await api.send("patch", variantPath(changed), 200, { version: 2, sku: "TEST-ARCHIVED" });
    // Gone for every endpoint, and no longer part of the order.
    await api.refuse("patch", variantPath(product), 404, "not_found", { version: 3 });
    await api.refuse("post", `${variantPath(product)}/stock-adjustments`, 404, "not_found", {
      delta: 1,
      note: "Test",
    });
  });

  it("archives one without units left without a movement", async () => {
    const soldOut = await withVariants(2);
    await api.adjust(soldOut, 1);
    await api.adjust(soldOut, -1);
    await api.send("delete", `${variantPath(soldOut)}?version=1`, 200);
    expect(await rowOf(variantId(soldOut))).toMatchObject({ stock: 0 });
    expect(await movementsOf(variantId(soldOut))).toHaveLength(2);

    const untracked = await withVariants(2);
    await api.adjust(untracked, 1);
    await api.send("patch", `/products/${untracked.id}`, 200, {
      version: 1,
      availability: "on_request",
    });
    await api.send("delete", `${variantPath(untracked)}?version=2`, 200);
    expect(await rowOf(variantId(untracked))).toMatchObject({ stock: null });
    expect((await rowOf(variantId(untracked)))?.archivedAt).toBeInstanceOf(Date);
    expect((await movementsOf(variantId(untracked))).map((row) => row.reason)).toEqual([
      "adjustment",
      "availability_changed",
    ]);
  });

  it("writes off exactly what simultaneous orders leave", async () => {
    const product = await withVariants(2);
    const id = variantId(product);
    await api.adjust(product, 10);
    await Promise.all([
      ...Array.from({ length: 5 }, () =>
        decrementStock(api.db, { variantId: id, quantity: 1, reason: "order" }),
      ),
      api.send("delete", `${variantPath(product)}?version=1`, 200),
    ]);
    expect((await rowOf(id))?.stock).toBe(0);
    const total = (await movementsOf(id)).reduce((sum, row) => sum + row.delta, 0);
    expect(total).toBe(0);
  });

  it("never removes or archives the last live variant", async () => {
    const product = await withVariants(2);
    await api.adjust(product, 1, 0);
    await api.adjust(product, 1, 1);
    const changed = await api.send<AdminProduct>(
      "delete",
      `${variantPath(product)}?version=1`,
      200,
    );
    // One archived variant is left next to it; it does not count.
    await api.refuse("delete", `${variantPath(changed)}?version=2`, 409, "last_variant");
    const single = await withVariants(1);
    await api.refuse("delete", `${variantPath(single)}?version=1`, 409, "last_variant");
  });

  it("lets only one of two simultaneous removals win", async () => {
    const product = await withVariants(2);
    const results = await Promise.allSettled(
      [0, 1].map((index) => api.send("delete", `${variantPath(product, index)}?version=1`, 200)),
    );
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const left = await api.send<AdminProduct>("get", `/products/${product.id}`, 200);
    expect(left.variants).toHaveLength(1);
  });
});

describe("stock adjustments", () => {
  it("go through the log with the note and the admin", async () => {
    const product = await withVariants(1);
    const path = `${variantPath(product)}/stock-adjustments`;
    const body = { delta: 5, note: "Test delivery" };
    const answer = await api.send<StockAdjustmentResponse>("post", path, 201, body);
    expect(answer).toEqual({ variantId: variantId(product), stock: 5 });
    await api.send("post", path, 201, { delta: -2, note: "Test recount" });
    expect(await movementsOf(variantId(product))).toMatchObject([
      { delta: 5, reason: "adjustment", note: "Test delivery", createdBy: api.admin.adminId },
      { delta: -2, reason: "adjustment", note: "Test recount", createdBy: api.admin.adminId },
    ]);
  });

  it("never take stock below zero", async () => {
    const product = await withVariants(1);
    await api.adjust(product, 1);
    const path = `${variantPath(product)}/stock-adjustments`;
    await api.refuse("post", path, 409, "not_enough_stock", { delta: -2, note: "Test" });
    expect((await rowOf(variantId(product)))?.stock).toBe(1);
  });

  it("are refused when stock is not tracked, without a note and for zero units", async () => {
    const product = await api.completeDraft({ availability: "on_request" });
    const path = `${variantPath(product)}/stock-adjustments`;
    await api.refuse("post", path, 409, "stock_not_tracked", { delta: 1, note: "Test" });
    await api.refuse("post", path, 400, "validation_failed", { delta: 1 });
    await api.refuse("post", path, 400, "validation_failed", { delta: 0, note: "Test" });
  });

  it("add up with orders that take units at the same time", async () => {
    const product = await withVariants(1);
    const id = variantId(product);
    await api.adjust(product, 10);
    await Promise.all([
      ...Array.from({ length: 5 }, () => api.adjust(product, 1)),
      ...Array.from({ length: 5 }, () =>
        decrementStock(api.db, { variantId: id, quantity: 1, reason: "order" }),
      ),
    ]);
    expect((await rowOf(id))?.stock).toBe(10);
  });
});
