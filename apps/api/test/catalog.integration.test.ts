// Catalog constraints in the database itself (#53; ADR-0017, #69), not only in application code.
import { eq, sql } from "drizzle-orm";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase } from "../src/db/database";
import type { Database } from "../src/db/database.tokens";
import {
  categories,
  categoryTranslations,
  collections,
  productAddonChoices,
  productAddonGroups,
  productAddonGroupTranslations,
  productCollections,
  products,
  productTranslations,
  productVariants,
  productVariantTranslations,
  stockMovements,
} from "../src/db/schema";
import {
  SqlState,
  createCategory,
  createProduct,
  expectDatabaseError,
} from "./support/catalog-fixtures";
import { createTestDatabase, type TestDatabase } from "./support/test-database";

let database: TestDatabase;
let pool: Pool;
let db: Database;

async function countRows(table: string, column: string, id: string): Promise<number> {
  const result = await pool.query<{ count: string }>(
    `select count(*) from ${table} where ${column} = $1`,
    [id],
  );
  return Number(result.rows[0]?.count);
}

async function createAddonGroup(
  productId: string,
  values: Partial<typeof productAddonGroups.$inferInsert> = {},
): Promise<string> {
  const [group] = await db
    .insert(productAddonGroups)
    .values({ productId, ...values })
    .returning({ id: productAddonGroups.id });
  if (!group) throw new Error("No add-on group was created");
  return group.id;
}

describe("catalog schema (integration)", () => {
  beforeAll(async () => {
    database = await createTestDatabase({ migrate: true });
    pool = new Pool({ connectionString: database.url, max: 2 });
    db = createDatabase(pool);
  });

  afterAll(async () => {
    await pool.end();
    await database.drop();
  });

  describe("keys and timestamps", () => {
    it("generates UUIDv7 keys", async () => {
      const id = await createCategory(db);
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    });

    it("sets updated_at on every update", async () => {
      const id = await createCategory(db);
      const [before] = await db.select().from(categories).where(eq(categories.id, id));
      await db.update(categories).set({ position: 1 }).where(eq(categories.id, id));
      const [after] = await db.select().from(categories).where(eq(categories.id, id));
      expect(after?.updatedAt.getTime()).toBeGreaterThan(before?.updatedAt.getTime() ?? 0);
      expect(after?.createdAt).toEqual(before?.createdAt);
    });
  });

  describe("variants", () => {
    it("rejects a negative stock", async () => {
      const { variantId } = await createProduct(db, { stock: 1 });
      await expectDatabaseError(
        db.update(productVariants).set({ stock: -1 }).where(eq(productVariants.id, variantId)),
        { code: SqlState.checkViolation, constraint: "product_variants_stock_not_negative" },
      );
    });

    it("rejects a price that is zero or negative", async () => {
      for (const priceAmount of [0, -1]) {
        await expectDatabaseError(createProduct(db, { priceAmount }), {
          code: SqlState.checkViolation,
          constraint: "product_variants_price_positive",
        });
      }
    });

    it("allows a price that is not set yet (NULL)", async () => {
      const { variantId } = await createProduct(db, { priceAmount: null });
      const [variant] = await db
        .select({ priceAmount: productVariants.priceAmount })
        .from(productVariants)
        .where(eq(productVariants.id, variantId));
      expect(variant?.priceAmount).toBeNull();
    });

    it("rejects a value outside an enum", async () => {
      await expectDatabaseError(
        db.execute(sql`insert into products (availability) values ('sold_out')`),
        { code: SqlState.invalidTextRepresentation },
      );
      await expectDatabaseError(
        db.execute(sql`insert into products (kind, availability) values ('bundle', 'in_stock')`),
        { code: SqlState.invalidTextRepresentation },
      );
      await expectDatabaseError(
        db.execute(
          sql`insert into product_variants (product_id, price_amount, currency) values (uuidv7(), 1, 'USD')`,
        ),
        { code: SqlState.invalidTextRepresentation },
      );
    });

    it("keeps a SKU unique among live variants", async () => {
      const first = await createProduct(db);
      const second = await createProduct(db);
      await db
        .update(productVariants)
        .set({ sku: "TEST-SKU-1" })
        .where(eq(productVariants.id, first.variantId));
      await expectDatabaseError(
        db
          .update(productVariants)
          .set({ sku: "TEST-SKU-1" })
          .where(eq(productVariants.id, second.variantId)),
        { code: SqlState.uniqueViolation, constraint: "product_variants_live_sku_unique" },
      );

      // An archived variant no longer blocks its SKU.
      await db
        .update(productVariants)
        .set({ archivedAt: new Date() })
        .where(eq(productVariants.id, first.variantId));
      await db
        .update(productVariants)
        .set({ sku: "TEST-SKU-1" })
        .where(eq(productVariants.id, second.variantId));
    });
  });

  describe("products", () => {
    it("needs a category when published or hidden, not as a draft or archived", async () => {
      await createProduct(db, { status: "draft" });
      for (const status of ["published", "hidden"] as const) {
        await expectDatabaseError(createProduct(db, { status }), {
          code: SqlState.checkViolation,
          constraint: "products_category_unless_draft_or_archived",
        });
      }
      const categoryId = await createCategory(db);
      await createProduct(db, { status: "published", categoryId });
    });

    it("is a product unless it is created as an accessory", async () => {
      const { productId } = await createProduct(db);
      const [product] = await db.select().from(products).where(eq(products.id, productId));
      expect(product?.kind).toBe("product");
    });

    it("needs no category as an accessory, also when published or hidden", async () => {
      for (const status of ["published", "hidden"] as const) {
        await createProduct(db, { kind: "accessory", status });
      }
    });

    it("archives a draft without a category that has stock movements", async () => {
      const { productId } = await createProduct(db, { status: "draft", stock: 2 });
      // It cannot be deleted (its variant has movements), so archiving is the way out.
      await db
        .update(products)
        .set({ status: "archived", archivedAt: new Date() })
        .where(eq(products.id, productId));
      const [product] = await db.select().from(products).where(eq(products.id, productId));
      expect(product).toMatchObject({ status: "archived", categoryId: null });
    });

    it("has archived_at exactly when archived", async () => {
      const categoryId = await createCategory(db);
      const { productId } = await createProduct(db, { status: "published", categoryId });
      await expectDatabaseError(
        db.update(products).set({ status: "archived" }).where(eq(products.id, productId)),
        { code: SqlState.checkViolation, constraint: "products_archived_at" },
      );
      await db
        .update(products)
        .set({ status: "archived", archivedAt: new Date() })
        .where(eq(products.id, productId));
    });

    it("has a positive lead time only when made to order", async () => {
      await expectDatabaseError(
        db.insert(products).values({ availability: "in_stock", leadTimeDays: 7 }),
        { code: SqlState.checkViolation, constraint: "products_lead_time" },
      );
      await expectDatabaseError(
        db.insert(products).values({ availability: "made_to_order", leadTimeDays: 0 }),
        { code: SqlState.checkViolation, constraint: "products_lead_time" },
      );
      await db.insert(products).values({ availability: "made_to_order", leadTimeDays: 14 });
    });
  });

  describe("translations", () => {
    it("allow one row per entity and locale", async () => {
      const { productId } = await createProduct(db);
      await db
        .insert(productTranslations)
        .values({ productId, locale: "pl", name: "Test product A", slug: "test-product-a" });
      await expectDatabaseError(
        db
          .insert(productTranslations)
          .values({ productId, locale: "pl", name: "Test product B", slug: "test-product-b" }),
        { code: SqlState.uniqueViolation, constraint: "product_translations_pkey" },
      );
    });

    it("keep a slug unique per locale, not across locales", async () => {
      const first = await createProduct(db);
      const second = await createProduct(db);
      await db.insert(productTranslations).values({
        productId: first.productId,
        locale: "pl",
        name: "Test product C",
        slug: "test-product-c",
      });
      await db.insert(productTranslations).values({
        productId: second.productId,
        locale: "en",
        name: "Test product C",
        slug: "test-product-c",
      });
      await expectDatabaseError(
        db.insert(productTranslations).values({
          productId: second.productId,
          locale: "pl",
          name: "Test product C",
          slug: "test-product-c",
        }),
        {
          code: SqlState.uniqueViolation,
          constraint: "product_translations_locale_slug_unique",
        },
      );
    });

    it("reject an empty name", async () => {
      const categoryId = await createCategory(db);
      await expectDatabaseError(
        db
          .insert(categoryTranslations)
          .values({ categoryId, locale: "uk", name: "", slug: "test-category-empty" }),
        { code: SqlState.checkViolation, constraint: "category_translations_name_not_empty" },
      );
    });

    it("reject an empty story; NULL means no story", async () => {
      const { productId } = await createProduct(db);
      const translation = { productId, name: "Test product S", slug: "test-product-s" };
      await db.insert(productTranslations).values({ ...translation, locale: "pl", story: null });
      await db
        .insert(productTranslations)
        .values({ ...translation, locale: "en", story: "Test story" });
      await expectDatabaseError(
        db.insert(productTranslations).values({ ...translation, locale: "uk", story: "" }),
        { code: SqlState.checkViolation, constraint: "product_translations_story_not_empty" },
      );
    });

    it("accept only Latin slugs, in every locale", async () => {
      const categoryId = await createCategory(db);
      for (const slug of ["", "ляльки", "Dolls", "two--hyphens", "-dolls", "dolls-"]) {
        await expectDatabaseError(
          db
            .insert(categoryTranslations)
            .values({ categoryId, locale: "uk", name: "Test category", slug }),
          { code: SqlState.checkViolation, constraint: "category_translations_slug_format" },
        );
      }
    });
  });

  describe("add-on groups", () => {
    it("allow one choice and one item by default, nothing required", async () => {
      const { productId } = await createProduct(db);
      const groupId = await createAddonGroup(productId);
      const [group] = await db
        .select()
        .from(productAddonGroups)
        .where(eq(productAddonGroups.id, groupId));
      expect(group).toMatchObject({ position: 0, maxChoices: 1, maxQuantity: 1, required: false });
    });

    it("reject a limit below one and a negative position", async () => {
      const { productId } = await createProduct(db);
      const cases = [
        [{ maxChoices: 0 }, "product_addon_groups_max_choices_positive"],
        [{ maxQuantity: 0 }, "product_addon_groups_max_quantity_positive"],
        [{ position: -1 }, "product_addon_groups_position_not_negative"],
      ] as const;
      for (const [values, constraint] of cases) {
        await expectDatabaseError(createAddonGroup(productId, values), {
          code: SqlState.checkViolation,
          constraint,
        });
      }
    });

    it("have one non-empty label per locale", async () => {
      const { productId } = await createProduct(db);
      const groupId = await createAddonGroup(productId);
      await db
        .insert(productAddonGroupTranslations)
        .values({ groupId, locale: "pl", label: "Test group A" });
      await expectDatabaseError(
        db
          .insert(productAddonGroupTranslations)
          .values({ groupId, locale: "pl", label: "Test group B" }),
        { code: SqlState.uniqueViolation, constraint: "product_addon_group_translations_pkey" },
      );
      await expectDatabaseError(
        db.insert(productAddonGroupTranslations).values({ groupId, locale: "en", label: "" }),
        {
          code: SqlState.checkViolation,
          constraint: "product_addon_group_translations_label_not_empty",
        },
      );
    });

    it("offer an accessory variant once per group, in any number of groups", async () => {
      const { productId } = await createProduct(db);
      const accessory = await createProduct(db, { kind: "accessory" });
      const first = await createAddonGroup(productId);
      const second = await createAddonGroup(productId, { position: 1 });
      await db
        .insert(productAddonChoices)
        .values({ groupId: first, variantId: accessory.variantId });
      await db
        .insert(productAddonChoices)
        .values({ groupId: second, variantId: accessory.variantId });
      await expectDatabaseError(
        db
          .insert(productAddonChoices)
          .values({ groupId: first, variantId: accessory.variantId, position: 1 }),
        {
          code: SqlState.uniqueViolation,
          constraint: "product_addon_choices_group_id_variant_id_unique",
        },
      );
    });

    it("reject a negative choice position", async () => {
      const { productId } = await createProduct(db);
      const accessory = await createProduct(db, { kind: "accessory" });
      const groupId = await createAddonGroup(productId);
      await expectDatabaseError(
        db
          .insert(productAddonChoices)
          .values({ groupId, variantId: accessory.variantId, position: -1 }),
        {
          code: SqlState.checkViolation,
          constraint: "product_addon_choices_position_not_negative",
        },
      );
    });
  });

  describe("deleting", () => {
    it("deletes a draft with everything it owns in one statement", async () => {
      const { productId, variantId } = await createProduct(db);
      const [collection] = await db
        .insert(collections)
        .values({ season: "test-season" })
        .returning({ id: collections.id });
      if (!collection) throw new Error("No collection was created");
      await db.insert(productTranslations).values({
        productId,
        locale: "pl",
        name: "Test product D",
        slug: "test-product-d",
      });
      await db
        .insert(productVariantTranslations)
        .values({ variantId, locale: "pl", label: "Test variant D" });
      await db.insert(productCollections).values({ productId, collectionId: collection.id });

      await db.delete(products).where(eq(products.id, productId));

      expect(await countRows("product_translations", "product_id", productId)).toBe(0);
      expect(await countRows("product_variants", "product_id", productId)).toBe(0);
      expect(await countRows("product_variant_translations", "variant_id", variantId)).toBe(0);
      expect(await countRows("product_collections", "product_id", productId)).toBe(0);
      expect(await countRows("collections", "id", collection.id)).toBe(1);
    });

    it("deletes a draft's add-on groups, not the accessories they offer", async () => {
      const { productId } = await createProduct(db);
      const accessory = await createProduct(db, { kind: "accessory" });
      const groupId = await createAddonGroup(productId);
      await db
        .insert(productAddonGroupTranslations)
        .values({ groupId, locale: "pl", label: "Test group D" });
      await db.insert(productAddonChoices).values({ groupId, variantId: accessory.variantId });

      await db.delete(products).where(eq(products.id, productId));

      expect(await countRows("product_addon_groups", "id", groupId)).toBe(0);
      expect(await countRows("product_addon_group_translations", "group_id", groupId)).toBe(0);
      expect(await countRows("product_addon_choices", "group_id", groupId)).toBe(0);
      expect(await countRows("product_variants", "id", accessory.variantId)).toBe(1);
    });

    it("keeps an accessory whose variant is offered", async () => {
      const { productId } = await createProduct(db);
      const accessory = await createProduct(db, { kind: "accessory" });
      const groupId = await createAddonGroup(productId);
      await db.insert(productAddonChoices).values({ groupId, variantId: accessory.variantId });

      await expectDatabaseError(
        db.delete(productVariants).where(eq(productVariants.id, accessory.variantId)),
        {
          code: SqlState.restrictViolation,
          constraint: "product_addon_choices_variant_id_product_variants_id_fkey",
        },
      );
      await expectDatabaseError(db.delete(products).where(eq(products.id, accessory.productId)), {
        code: SqlState.restrictViolation,
        constraint: "product_addon_choices_variant_id_product_variants_id_fkey",
      });
      expect(await countRows("products", "id", accessory.productId)).toBe(1);
    });

    it("keeps a product whose variant has stock movements", async () => {
      const { productId } = await createProduct(db, { stock: 2 });
      await expectDatabaseError(db.delete(products).where(eq(products.id, productId)), {
        code: SqlState.restrictViolation,
        constraint: "stock_movements_variant_id_product_variants_id_fkey",
      });
      expect(await countRows("products", "id", productId)).toBe(1);
    });

    it("keeps a category that has products or subcategories", async () => {
      const withProduct = await createCategory(db);
      await createProduct(db, { status: "published", categoryId: withProduct });
      await expectDatabaseError(db.delete(categories).where(eq(categories.id, withProduct)), {
        code: SqlState.restrictViolation,
        constraint: "products_category_id_categories_id_fkey",
      });

      const parent = await createCategory(db);
      await createCategory(db, parent);
      await expectDatabaseError(db.delete(categories).where(eq(categories.id, parent)), {
        code: SqlState.restrictViolation,
        constraint: "categories_parent_id_categories_id_fkey",
      });
    });

    it("keeps a category from being its own parent", async () => {
      const id = await createCategory(db);
      await expectDatabaseError(
        db.update(categories).set({ parentId: id }).where(eq(categories.id, id)),
        { code: SqlState.checkViolation, constraint: "categories_not_own_parent" },
      );
    });
  });

  describe("stock_movements", () => {
    it("is append-only: UPDATE and DELETE are rejected", async () => {
      const { variantId } = await createProduct(db, { stock: 3 });
      const where = eq(stockMovements.variantId, variantId);

      await expectDatabaseError(db.update(stockMovements).set({ note: "changed" }).where(where), {
        code: SqlState.featureNotSupported,
        message: /append-only: UPDATE/,
      });
      await expectDatabaseError(db.delete(stockMovements).where(where), {
        code: SqlState.featureNotSupported,
        message: /append-only: DELETE/,
      });
      expect(await countRows("stock_movements", "variant_id", variantId)).toBe(1);
    });

    it("rejects a zero delta", async () => {
      const { variantId } = await createProduct(db);
      await expectDatabaseError(
        db.insert(stockMovements).values({ variantId, delta: 0, reason: "adjustment" }),
        { code: SqlState.checkViolation, constraint: "stock_movements_delta_not_zero" },
      );
    });
  });
});
