// Stock rules (ADR-0005, #53) against a real PostgreSQL 18.
import { eq, sum } from "drizzle-orm";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  adjustStock,
  decrementStock,
  startTrackingStock,
  stopTrackingStock,
} from "../src/catalog/stock.repository";
import { createDatabase } from "../src/db/database";
import type { Database } from "../src/db/database.tokens";
import { productVariants, stockMovements } from "../src/db/schema";
import { createProduct } from "./support/catalog-fixtures";
import { createTestDatabase, type TestDatabase } from "./support/test-database";

let database: TestDatabase;
let pool: Pool;
let db: Database;

async function stockOf(variantId: string): Promise<number | null> {
  const [variant] = await db
    .select({ stock: productVariants.stock })
    .from(productVariants)
    .where(eq(productVariants.id, variantId));
  if (!variant) throw new Error("No such variant");
  return variant.stock;
}

async function movementsOf(variantId: string) {
  return db
    .select()
    .from(stockMovements)
    .where(eq(stockMovements.variantId, variantId))
    .orderBy(stockMovements.createdAt, stockMovements.id);
}

async function movementTotal(variantId: string): Promise<number> {
  const [row] = await db
    .select({ total: sum(stockMovements.delta).mapWith(Number) })
    .from(stockMovements)
    .where(eq(stockMovements.variantId, variantId));
  return row?.total ?? 0;
}

describe("stock (integration)", () => {
  beforeAll(async () => {
    database = await createTestDatabase({ migrate: true });
    // Enough connections for the concurrency test to run many decrements truly in parallel.
    pool = new Pool({ connectionString: database.url, max: 20 });
    db = createDatabase(pool);
  });

  afterAll(async () => {
    await pool.end();
    await database.drop();
  });

  describe("decrementStock", () => {
    it("takes units out of stock and logs the movement", async () => {
      const { variantId } = await createProduct(db, { stock: 5 });
      const referenceId = "0193f7a0-0000-7000-8000-000000000001";

      const result = await decrementStock(db, {
        variantId,
        quantity: 2,
        reason: "order",
        referenceId,
      });

      expect(result).toMatchObject({ ok: true, stock: 3 });
      expect(await stockOf(variantId)).toBe(3);
      const movements = await movementsOf(variantId);
      expect(movements.at(-1)).toMatchObject({
        id: result.ok ? result.movementId : undefined,
        delta: -2,
        reason: "order",
        referenceId,
        createdBy: null,
      });
      expect(await movementTotal(variantId)).toBe(3);
    });

    it("can take the last units", async () => {
      const { variantId } = await createProduct(db, { availability: "one_of_a_kind", stock: 1 });
      expect(
        await decrementStock(db, { variantId, quantity: 1, reason: "fair_sold" }),
      ).toMatchObject({ ok: true, stock: 0 });
      expect(await stockOf(variantId)).toBe(0);
    });

    it("refuses more than is in stock and changes nothing", async () => {
      const { variantId } = await createProduct(db, { stock: 2 });
      const before = await movementsOf(variantId);

      expect(await decrementStock(db, { variantId, quantity: 3, reason: "order" })).toEqual({
        ok: false,
        error: "not_enough_stock",
      });
      expect(await stockOf(variantId)).toBe(2);
      expect(await movementsOf(variantId)).toEqual(before);
    });

    it("never sells a variant that does not track stock (NULL stock)", async () => {
      const { variantId } = await createProduct(db, { availability: "made_to_order", stock: null });

      expect(await decrementStock(db, { variantId, quantity: 1, reason: "order" })).toEqual({
        ok: false,
        error: "not_enough_stock",
      });
      expect(await stockOf(variantId)).toBeNull();
      expect(await movementsOf(variantId)).toEqual([]);
    });

    it("never sells an archived variant", async () => {
      const { variantId } = await createProduct(db, { stock: 2 });
      await db
        .update(productVariants)
        .set({ archivedAt: new Date() })
        .where(eq(productVariants.id, variantId));
      expect(await decrementStock(db, { variantId, quantity: 1, reason: "order" })).toEqual({
        ok: false,
        error: "not_enough_stock",
      });
      expect(await stockOf(variantId)).toBe(2);
    });

    it("reports a variant that does not exist as not enough stock", async () => {
      const variantId = "0193f7a0-0000-7000-8000-0000000000ff";
      expect(await decrementStock(db, { variantId, quantity: 1, reason: "order" })).toEqual({
        ok: false,
        error: "not_enough_stock",
      });
    });

    it("rejects a quantity that is not a positive integer", async () => {
      const { variantId } = await createProduct(db, { stock: 5 });
      for (const quantity of [0, -1, 1.5, Number.NaN]) {
        await expect(decrementStock(db, { variantId, quantity, reason: "order" })).rejects.toThrow(
          RangeError,
        );
      }
      expect(await stockOf(variantId)).toBe(5);
    });

    it("rolls back with the transaction it takes part in", async () => {
      const { variantId } = await createProduct(db, { stock: 4 });

      await expect(
        db.transaction(async (tx) => {
          const result = await decrementStock(tx, { variantId, quantity: 1, reason: "order" });
          expect(result.ok).toBe(true);
          throw new Error("The order failed later");
        }),
      ).rejects.toThrow("The order failed later");

      expect(await stockOf(variantId)).toBe(4);
      expect(await movementTotal(variantId)).toBe(4);
    });
  });

  describe("adjustStock", () => {
    it("adds and removes units with the reason adjustment", async () => {
      const { variantId } = await createProduct(db, { stock: 3 });
      const createdBy = "0193f7a0-0000-7000-8000-00000000a001";

      expect(
        await adjustStock(db, { variantId, delta: 4, note: "Counted again", createdBy }),
      ).toMatchObject({ ok: true, stock: 7 });
      expect(await adjustStock(db, { variantId, delta: -2, createdBy })).toMatchObject({
        ok: true,
        stock: 5,
      });

      const movements = await movementsOf(variantId);
      expect(movements.slice(-2)).toMatchObject([
        { delta: 4, reason: "adjustment", note: "Counted again", createdBy },
        { delta: -2, reason: "adjustment", note: null, createdBy },
      ]);
      expect(await movementTotal(variantId)).toBe(5);
    });

    it("never takes stock below zero", async () => {
      const { variantId } = await createProduct(db, { stock: 1 });
      expect(await adjustStock(db, { variantId, delta: -2 })).toEqual({
        ok: false,
        error: "not_enough_stock",
      });
      expect(await stockOf(variantId)).toBe(1);
    });

    it("rejects a zero, fractional or out-of-range delta", async () => {
      const { variantId } = await createProduct(db, { stock: 1 });
      for (const delta of [0, 0.5, 3_000_000_000, -3_000_000_000]) {
        await expect(adjustStock(db, { variantId, delta })).rejects.toThrow(RangeError);
      }
      await expect(
        decrementStock(db, { variantId, quantity: 3_000_000_000, reason: "order" }),
      ).rejects.toThrow(RangeError);
      expect(await stockOf(variantId)).toBe(1);
    });
  });

  describe("stopTrackingStock and startTrackingStock", () => {
    it("write off the units left, then start again at 0 without a movement", async () => {
      const { productId, variantId } = await createProduct(db, { stock: 4 });

      await db.transaction((tx) =>
        stopTrackingStock(tx, productId, { note: "availability changed" }),
      );
      expect(await stockOf(variantId)).toBeNull();
      expect(await movementTotal(variantId)).toBe(0);
      const movements = await movementsOf(variantId);
      expect(movements.at(-1)).toMatchObject({
        delta: -4,
        reason: "adjustment",
        note: "availability changed",
      });

      await db.transaction((tx) => startTrackingStock(tx, productId));
      expect(await stockOf(variantId)).toBe(0);
      expect(await movementsOf(variantId)).toHaveLength(movements.length);
    });

    it("write off archived variants too", async () => {
      const { productId, variantId } = await createProduct(db, { stock: 3 });
      await db
        .update(productVariants)
        .set({ archivedAt: new Date() })
        .where(eq(productVariants.id, variantId));
      await db.transaction((tx) => stopTrackingStock(tx, productId, {}));
      expect(await stockOf(variantId)).toBeNull();
      expect(await movementTotal(variantId)).toBe(0);
    });

    it("write no movement when nothing is left", async () => {
      const { productId, variantId } = await createProduct(db, { stock: 0 });
      await db.transaction((tx) => stopTrackingStock(tx, productId, {}));
      expect(await stockOf(variantId)).toBeNull();
      expect(await movementsOf(variantId)).toHaveLength(0);
    });

    it("keep the log adding up while orders take units at the same time", async () => {
      const { productId, variantId } = await createProduct(db, { stock: 10 });
      await Promise.all([
        ...Array.from({ length: 5 }, () =>
          decrementStock(db, { variantId, quantity: 1, reason: "order" }),
        ),
        db.transaction((tx) => stopTrackingStock(tx, productId, {})),
      ]);
      expect(await stockOf(variantId)).toBeNull();
      expect(await movementTotal(variantId)).toBe(0);
    });
  });

  describe("when writing the movement fails", () => {
    // An invalid uuid makes the movement INSERT fail after the stock UPDATE has succeeded.
    const createdBy = "not-a-uuid";

    it("leaves the stock unchanged", async () => {
      const { variantId } = await createProduct(db, { stock: 3 });
      const before = await movementsOf(variantId);

      await expect(adjustStock(db, { variantId, delta: 1, createdBy })).rejects.toThrow();

      expect(await stockOf(variantId)).toBe(3);
      expect(await movementsOf(variantId)).toEqual(before);
    });

    it("rolls back only its savepoint inside a larger transaction", async () => {
      const { variantId } = await createProduct(db, { stock: 3 });
      const other = await createProduct(db, { stock: 3 });

      await db.transaction(async (tx) => {
        await expect(adjustStock(tx, { variantId, delta: 1, createdBy })).rejects.toThrow();
        // The transaction is still usable and commits the rest of its work.
        const result = await decrementStock(tx, {
          variantId: other.variantId,
          quantity: 1,
          reason: "order",
        });
        expect(result.ok).toBe(true);
      });

      expect(await stockOf(variantId)).toBe(3);
      expect(await movementTotal(variantId)).toBe(3);
      expect(await stockOf(other.variantId)).toBe(2);
      expect(await movementTotal(other.variantId)).toBe(2);
    });
  });

  describe("concurrent decrements of one variant", () => {
    it("sell exactly the stock, never more", async () => {
      const { variantId } = await createProduct(db, { stock: 20 });

      const results = await Promise.all(
        Array.from({ length: 50 }, () =>
          decrementStock(db, { variantId, quantity: 1, reason: "order" }),
        ),
      );

      expect(results.filter((result) => result.ok)).toHaveLength(20);
      expect(await stockOf(variantId)).toBe(0);
      expect(await movementTotal(variantId)).toBe(0);
    });

    it("keep stock at or above zero, and the log adds up, for mixed quantities", async () => {
      const initial = 37;
      const { variantId } = await createProduct(db, { stock: initial });
      const quantities = Array.from({ length: 60 }, (_, index) => (index % 3) + 1);

      const results = await Promise.all(
        quantities.map((quantity, index) =>
          decrementStock(db, {
            variantId,
            quantity,
            reason: index % 2 === 0 ? "order" : "fair_taken",
          }),
        ),
      );

      const sold = quantities
        .filter((_, index) => results[index]?.ok)
        .reduce((total, quantity) => total + quantity, 0);
      const stock = await stockOf(variantId);
      expect(stock).toBeGreaterThanOrEqual(0);
      expect(stock).toBe(initial - sold);
      expect(await movementTotal(variantId)).toBe(stock);
      // Every success reported the stock it left behind; none went below zero.
      for (const result of results) if (result.ok) expect(result.stock).toBeGreaterThanOrEqual(0);
    });
  });
});
