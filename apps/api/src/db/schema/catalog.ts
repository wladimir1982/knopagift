// Catalog tables (docs/plan.md, section 4; ADR-0005; #53).
//
// Foreign keys: rows a parent owns (translations, variants, product_collections) are deleted with
// it (ON DELETE CASCADE), so deleting a draft product is one statement. References to something the
// row does not own use RESTRICT: a category with products or subcategories, and a variant with
// stock movements, cannot be deleted.
//
// Rules that span tables are enforced in the service layer, not here: every product has at least one
// variant; categories are at most two levels deep; a variant has a stock count exactly when its
// product's availability tracks stock (`tracksStock` in packages/contracts). Stock functions treat a
// NULL stock as "not enough stock", so a misconfigured product can never oversell.
import { AVAILABILITIES, PRODUCT_STATUSES, STOCK_MOVEMENT_REASONS } from "@knopagift/contracts";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  primaryKey,
  snakeCase,
  text,
  unique,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { id, timestamps, timestamptz } from "../columns";
import { currencyEnum, localeEnum } from "./common";

export const productStatusEnum = pgEnum("product_status", PRODUCT_STATUSES);
export const availabilityEnum = pgEnum("availability", AVAILABILITIES);
export const stockMovementReasonEnum = pgEnum("stock_movement_reason", STOCK_MOVEMENT_REASONS);

/** Name, slug, description and SEO fields of a category, collection or product in one locale. */
function pageTranslationColumns() {
  return {
    locale: localeEnum().notNull(),
    name: text().notNull(),
    /** Unique per locale within one entity type; URLs never contain UUIDs (ADR-0005). */
    slug: text().notNull(),
    description: text(),
    seoTitle: text(),
    seoDescription: text(),
    ...timestamps(),
  };
}

// ---------------------------------------------------------------------------------------------
// Categories: what it is (toys → amigurumi). At most two levels, checked by the service layer.

export const categories = snakeCase.table(
  "categories",
  {
    id: id(),
    parentId: uuid().references((): AnyPgColumn => categories.id, { onDelete: "restrict" }),
    /** Display order among siblings. */
    position: integer().notNull().default(0),
    ...timestamps(),
  },
  (table) => [
    check("categories_not_own_parent", sql`${table.parentId} <> ${table.id}`),
    check("categories_position_not_negative", sql`${table.position} >= 0`),
    index().on(table.parentId),
  ],
);

export const categoryTranslations = snakeCase.table(
  "category_translations",
  {
    categoryId: uuid()
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
    ...pageTranslationColumns(),
  },
  (table) => [
    primaryKey({ columns: [table.categoryId, table.locale] }),
    unique().on(table.locale, table.slug),
    check("category_translations_name_not_empty", sql`${table.name} <> ''`),
    check("category_translations_slug_not_empty", sql`${table.slug} <> ''`),
  ],
);

// ---------------------------------------------------------------------------------------------
// Collections: what it is for (Christmas, Easter, wedding); many-to-many with products.

export const collections = snakeCase.table(
  "collections",
  {
    id: id(),
    /** Internal label for the admin app, e.g. "christmas-2026"; not shown to customers. */
    season: text(),
    /** The storefront shows the collection from this moment; NULL means "already". */
    activeFrom: timestamptz(),
    /** … until this moment; NULL means "no end". */
    activeTo: timestamptz(),
    ...timestamps(),
  },
  (table) => [
    check("collections_season_not_empty", sql`${table.season} <> ''`),
    check(
      "collections_active_range",
      sql`${table.activeFrom} IS NULL OR ${table.activeTo} IS NULL OR ${table.activeFrom} < ${table.activeTo}`,
    ),
  ],
);

export const collectionTranslations = snakeCase.table(
  "collection_translations",
  {
    collectionId: uuid()
      .notNull()
      .references(() => collections.id, { onDelete: "cascade" }),
    ...pageTranslationColumns(),
  },
  (table) => [
    primaryKey({ columns: [table.collectionId, table.locale] }),
    unique().on(table.locale, table.slug),
    check("collection_translations_name_not_empty", sql`${table.name} <> ''`),
    check("collection_translations_slug_not_empty", sql`${table.slug} <> ''`),
  ],
);

// ---------------------------------------------------------------------------------------------
// Products

export const products = snakeCase.table(
  "products",
  {
    id: id(),
    status: productStatusEnum().notNull().default("draft"),
    availability: availabilityEnum().notNull(),
    /** Days to make the product; only for `made_to_order` (required there when publishing, #54). */
    leadTimeDays: integer(),
    /**
     * Required while the product is published or hidden. Optional for a draft, and for an archived
     * product, so a draft without a category that already has stock movements can be archived.
     */
    categoryId: uuid().references(() => categories.id, { onDelete: "restrict" }),
    /** Set exactly when the status is `archived`. */
    archivedAt: timestamptz(),
    ...timestamps(),
  },
  (table) => [
    check(
      "products_category_unless_draft_or_archived",
      sql`${table.status} IN ('draft', 'archived') OR ${table.categoryId} IS NOT NULL`,
    ),
    check(
      "products_lead_time",
      sql`${table.leadTimeDays} IS NULL OR (${table.availability} = 'made_to_order' AND ${table.leadTimeDays} > 0)`,
    ),
    check(
      "products_archived_at",
      sql`(${table.status} = 'archived') = (${table.archivedAt} IS NOT NULL)`,
    ),
    index().on(table.categoryId),
  ],
);

export const productTranslations = snakeCase.table(
  "product_translations",
  {
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    ...pageTranslationColumns(),
  },
  (table) => [
    primaryKey({ columns: [table.productId, table.locale] }),
    unique().on(table.locale, table.slug),
    check("product_translations_name_not_empty", sql`${table.name} <> ''`),
    check("product_translations_slug_not_empty", sql`${table.slug} <> ''`),
  ],
);

export const productCollections = snakeCase.table(
  "product_collections",
  {
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    // A collection that still has products cannot be deleted; remove them from it first.
    collectionId: uuid()
      .notNull()
      .references(() => collections.id, { onDelete: "restrict" }),
    ...timestamps(),
  },
  (table) => [
    primaryKey({ columns: [table.productId, table.collectionId] }),
    index().on(table.collectionId),
  ],
);

// ---------------------------------------------------------------------------------------------
// Variants and stock

/**
 * Every product has at least one variant (service layer); a product without options has one
 * default variant, without a label, that carries its price and stock.
 */
export const productVariants = snakeCase.table(
  "product_variants",
  {
    id: id(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    sku: text().unique(),
    /** Price in minor units of `currency` (ADR-0004: { amount, currency }). */
    priceAmount: integer().notNull(),
    currency: currencyEnum().notNull().default("PLN"),
    /**
     * Units in stock, or NULL when the product's availability does not track stock. Change it only
     * through the stock functions in src/catalog, which also write `stock_movements`.
     */
    stock: integer(),
    /** Display order among the product's variants. */
    position: integer().notNull().default(0),
    ...timestamps(),
  },
  (table) => [
    check("product_variants_price_not_negative", sql`${table.priceAmount} >= 0`),
    check("product_variants_stock_not_negative", sql`${table.stock} >= 0`),
    check("product_variants_sku_not_empty", sql`${table.sku} <> ''`),
    check("product_variants_position_not_negative", sql`${table.position} >= 0`),
    index().on(table.productId),
  ],
);

/** The variant's label in one locale, e.g. "Red, M". The default variant has none. */
export const productVariantTranslations = snakeCase.table(
  "product_variant_translations",
  {
    variantId: uuid().notNull(),
    locale: localeEnum().notNull(),
    label: text().notNull(),
    ...timestamps(),
  },
  (table) => [
    primaryKey({ columns: [table.variantId, table.locale] }),
    // Named here: the generated name is longer than PostgreSQL allows, so Drizzle would hash it.
    foreignKey({
      name: "product_variant_translations_variant_id_fkey",
      columns: [table.variantId],
      foreignColumns: [productVariants.id],
    }).onDelete("cascade"),
    check("product_variant_translations_label_not_empty", sql`${table.label} <> ''`),
  ],
);

/**
 * Append-only log of every stock change (ADR-0005), written in the same transaction as the change.
 * A trigger in the migration rejects UPDATE and DELETE, so the table has no `updated_at`. For a
 * variant whose stock was only ever changed through it, the deltas add up to the current stock.
 */
export const stockMovements = snakeCase.table(
  "stock_movements",
  {
    id: id(),
    variantId: uuid()
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict" }),
    /** Signed change: negative when stock leaves (order, fair taken), positive when it returns. */
    delta: integer().notNull(),
    reason: stockMovementReasonEnum().notNull(),
    /** The order, fair or other record behind the change; no foreign key (it points at several tables). */
    referenceId: uuid(),
    note: text(),
    /** The admin who made the change; NULL for system movements such as online orders. */
    createdBy: uuid(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (table) => [
    check("stock_movements_delta_not_zero", sql`${table.delta} <> 0`),
    index().on(table.variantId, table.createdAt),
  ],
);
