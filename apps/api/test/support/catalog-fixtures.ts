// Catalog rows for integration tests: clearly fake placeholders (CLAUDE.md, rule 8).
import {
  LOCALES,
  type Availability,
  type ProductKind,
  type ProductStatus,
} from "@knopagift/contracts";
import { DatabaseError } from "pg";
import { expect } from "vitest";
import { adjustStock } from "../../src/catalog/stock.repository";
import type { Database } from "../../src/db/database.tokens";
import {
  categories,
  productMedia,
  productMediaTranslations,
  products,
  productVariants,
} from "../../src/db/schema";

export interface TestProduct {
  productId: string;
  variantId: string;
}

export async function createCategory(db: Database, parentId?: string): Promise<string> {
  const [category] = await db
    .insert(categories)
    .values({ parentId })
    .returning({ id: categories.id });
  if (!category) throw new Error("No category was created");
  return category.id;
}

/**
 * A product with one default variant. A starting stock is added through `adjustStock`, so the
 * movement log adds up to the stock from the start.
 */
export async function createProduct(
  db: Database,
  options: {
    kind?: ProductKind;
    availability?: Availability;
    status?: ProductStatus;
    categoryId?: string;
    stock?: number | null;
    /** Null: "not set yet". */
    priceAmount?: number | null;
  } = {},
): Promise<TestProduct> {
  const [product] = await db
    .insert(products)
    .values({
      // Undefined leaves the kind to the column default.
      kind: options.kind,
      availability: options.availability ?? "in_stock",
      status: options.status ?? "draft",
      categoryId: options.categoryId,
    })
    .returning({ id: products.id });
  if (!product) throw new Error("No product was created");

  const stock = options.stock === undefined ? 0 : options.stock;
  const [variant] = await db
    .insert(productVariants)
    .values({
      productId: product.id,
      priceAmount: options.priceAmount === undefined ? 100 : options.priceAmount,
      stock: stock === null ? null : 0,
    })
    .returning({ id: productVariants.id });
  if (!variant) throw new Error("No variant was created");

  if (stock) {
    const result = await adjustStock(db, {
      variantId: variant.id,
      delta: stock,
      note: "Test stock",
    });
    if (!result.ok) throw new Error("The starting stock was not set");
  }
  return { productId: product.id, variantId: variant.id };
}

/**
 * A ready primary image with an alt text in every locale, which publishing requires. Written
 * directly, because only the worker makes media ready (#74). It has no files.
 */
export async function addPrimaryImage(db: Database, productId: string): Promise<string> {
  const [media] = await db
    .insert(productMedia)
    .values({
      productId,
      type: "image",
      provenance: "photo",
      status: "ready",
      isPrimary: true,
      width: 1200,
      height: 1200,
    })
    .returning({ id: productMedia.id });
  if (!media) throw new Error("No media was created");
  await db
    .insert(productMediaTranslations)
    .values(LOCALES.map((locale) => ({ mediaId: media.id, locale, alt: "Test alt text" })));
  return media.id;
}

/** The PostgreSQL error behind a failed query (Drizzle wraps it as the cause). */
function databaseError(error: unknown): DatabaseError | undefined {
  if (error instanceof DatabaseError) return error;
  if (error instanceof Error && error.cause !== undefined) return databaseError(error.cause);
  return undefined;
}

/** Expects the query to fail in PostgreSQL with this SQLSTATE and, when given, this constraint. */
export async function expectDatabaseError(
  query: PromiseLike<unknown>,
  expected: { code: string; constraint?: string; message?: RegExp },
): Promise<void> {
  let failure: unknown;
  try {
    await query;
  } catch (error) {
    failure = error;
  }
  const error = databaseError(failure);
  expect(error, "the query should fail in PostgreSQL").toBeDefined();
  expect(error?.code).toBe(expected.code);
  if (expected.constraint) expect(error?.constraint).toBe(expected.constraint);
  if (expected.message) expect(error?.message).toMatch(expected.message);
}

/** SQLSTATE codes used by the tests. */
export const SqlState = {
  checkViolation: "23514",
  uniqueViolation: "23505",
  restrictViolation: "23001",
  featureNotSupported: "0A000",
  invalidTextRepresentation: "22P02",
} as const;
