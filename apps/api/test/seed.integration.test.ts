// The local catalog seed (#53) against a real PostgreSQL 18.
import { eq, sql } from "drizzle-orm";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase } from "../src/db/database";
import type { Database } from "../src/db/database.tokens";
import { productTranslations, productVariants, stockMovements } from "../src/db/schema";
import { seedCatalog } from "../src/db/seeding";
import { createTestDatabase, type TestDatabase } from "./support/test-database";

let database: TestDatabase;
let pool: Pool;
let db: Database;

async function count(table: string): Promise<number> {
  const result = await pool.query<{ count: string }>(`select count(*) from ${table}`);
  return Number(result.rows[0]?.count);
}

describe("catalog seed (integration)", () => {
  beforeAll(async () => {
    database = await createTestDatabase({ migrate: true });
    pool = new Pool({ connectionString: database.url, max: 1 });
    db = createDatabase(pool);
  });

  afterAll(async () => {
    await pool.end();
    await database.drop();
  });

  it("fills an empty catalog with placeholders in every locale", async () => {
    const summary = await seedCatalog(db, { reset: false });

    expect(summary).toEqual({ categories: 3, collections: 1, products: 8, variants: 9 });
    expect(await count("products")).toBe(8);
    expect(await count("product_translations")).toBe(8 * 3);
    const names = await db
      .select({ name: productTranslations.name })
      .from(productTranslations)
      .where(eq(productTranslations.locale, "uk"));
    for (const { name } of names) expect(name).toMatch(/^Test product \d+ \[uk\]$/);
  });

  it("leaves a movement log that adds up to every stock", async () => {
    const rows = await db
      .select({
        stock: productVariants.stock,
        total: sql<number>`coalesce(sum(${stockMovements.delta}), 0)`.mapWith(Number),
      })
      .from(productVariants)
      .leftJoin(stockMovements, eq(stockMovements.variantId, productVariants.id))
      .groupBy(productVariants.id);
    for (const row of rows) expect(row.total).toBe(row.stock ?? 0);
  });

  it("refuses to run when the catalog is not empty", async () => {
    await expect(seedCatalog(db, { reset: false })).rejects.toThrow(/not empty.*--reset/);
    expect(await count("products")).toBe(8);
  });

  it("replaces the catalog with --reset, movements included", async () => {
    const movementsBefore = await count("stock_movements");

    await seedCatalog(db, { reset: true });

    expect(await count("products")).toBe(8);
    expect(await count("categories")).toBe(3);
    expect(await count("stock_movements")).toBe(movementsBefore);
  });
});
