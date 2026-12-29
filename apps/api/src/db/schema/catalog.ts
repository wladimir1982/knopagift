// Catalog tables (docs/plan.md, section 4; ADR-0005; ADR-0017; #53, #69).
//
// Foreign keys: rows a parent owns (translations, variants, product_collections, add-on groups with
// their translations and choices) are deleted with it (ON DELETE CASCADE), so deleting a draft
// product is one statement. References to something the row does not own use RESTRICT: a category
// with products or subcategories, a variant with stock movements, and a variant offered as an add-on
// choice cannot be deleted.
//
// Rules that span tables are enforced in the service layer, not here: every product has at least one
// live (not archived) variant; categories are at most two levels deep; a variant has a stock count
// exactly when its product's availability tracks stock (`tracksStock` in packages/contracts); a
// `one_of_a_kind` product has one live variant with a stock of 0 or 1 (src/catalog/one-of-a-kind.ts). Stock
// functions treat a NULL stock as "not enough stock", so a misconfigured product can never oversell.
//
// Accessories and add-on groups (ADR-0017) add these service-layer rules (#70): `products.kind`
// cannot change after creation; an accessory belongs to no collections and has no add-on groups; an
// add-on choice points to a variant of an `accessory` product. `max_choices` may exceed the number of
// choices, because choices can be added later.
import {
  AVAILABILITIES,
  PRODUCT_KINDS,
  PRODUCT_STATUSES,
  STOCK_MOVEMENT_REASONS,
} from "@knopagift/contracts";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  primaryKey,
  snakeCase,
  text,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { id, timestamps, timestamptz } from "../columns";
import { currencyEnum, localeEnum } from "./common";

export const productKindEnum = pgEnum("product_kind", PRODUCT_KINDS);
export const productStatusEnum = pgEnum("product_status", PRODUCT_STATUSES);
export const availabilityEnum = pgEnum("availability", AVAILABILITIES);
export const stockMovementReasonEnum = pgEnum("stock_movement_reason", STOCK_MOVEMENT_REASONS);

/**
 * Optimistic lock (#54): every admin update sends the version it was based on and adds one, so a
 * stale form is refused instead of overwriting newer data. A number, not `updated_at`: JavaScript
 * dates drop PostgreSQL's microseconds, and a product's version must not change with its stock.
 */
function version() {
  return integer().notNull().default(1);
}

/** The slug format of packages/contracts (SlugSchema): Latin only, in every locale. */
function slugFormat(slug: AnyPgColumn) {
  return sql`${slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`;
}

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
    version: version(),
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
    check("category_translations_slug_format", slugFormat(table.slug)),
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
    /** Display order among all collections. */
    position: integer().notNull().default(0),
    version: version(),
    ...timestamps(),
  },
  (table) => [
    check("collections_season_not_empty", sql`${table.season} <> ''`),
    check("collections_position_not_negative", sql`${table.position} >= 0`),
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
    check("collection_translations_slug_format", slugFormat(table.slug)),
  ],
);

// ---------------------------------------------------------------------------------------------
// Products

export const products = snakeCase.table(
  "products",
  {
    id: id(),
    /** `product` or `accessory` (ADR-0017); set when the product is created and never changed. */
    kind: productKindEnum().notNull().default("product"),
    status: productStatusEnum().notNull().default("draft"),
    availability: availabilityEnum().notNull(),
    /** Days to make the product; only for `made_to_order` (required there when publishing, #54). */
    leadTimeDays: integer(),
    /**
     * Required while a product is published or hidden. Optional for a draft, and for an archived
     * product, so a draft without a category that already has stock movements can be archived.
     * Always optional for an accessory, which is never listed (ADR-0017).
     */
    categoryId: uuid().references(() => categories.id, { onDelete: "restrict" }),
    /** Set exactly when the status is `archived`. */
    archivedAt: timestamptz(),
    /**
     * Covers the product's translations, collections, variants and add-on groups too, but not
     * their stock.
     */
    version: version(),
    ...timestamps(),
  },
  (table) => [
    check(
      "products_category_unless_draft_or_archived",
      sql`${table.kind} = 'accessory' OR ${table.status} IN ('draft', 'archived') OR ${table.categoryId} IS NOT NULL`,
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
    /** Optional story shown in its own section of the product page (ADR-0017); NULL means none. */
    story: text(),
  },
  (table) => [
    primaryKey({ columns: [table.productId, table.locale] }),
    unique().on(table.locale, table.slug),
    check("product_translations_name_not_empty", sql`${table.name} <> ''`),
    check("product_translations_slug_format", slugFormat(table.slug)),
    check("product_translations_story_not_empty", sql`${table.story} <> ''`),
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
 * Every product has at least one live variant (service layer); a product without options has one
 * default variant, without a label, that carries its price and stock.
 */
export const productVariants = snakeCase.table(
  "product_variants",
  {
    id: id(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    /** Unique among live variants, so an archived variant does not block its SKU. */
    sku: text(),
    /**
     * Price in minor units of `currency` (ADR-0004: { amount, currency }). NULL means "not set yet":
     * allowed in a draft, never in a published or hidden product (service layer). Zero is not a price.
     */
    priceAmount: integer(),
    currency: currencyEnum().notNull().default("PLN"),
    /**
     * Units in stock, or NULL when the product's availability does not track stock. Change it only
     * through the stock functions in src/catalog, which also write `stock_movements`.
     */
    stock: integer(),
    /** Display order among the product's variants. */
    position: integer().notNull().default(0),
    /**
     * Set when a variant with stock movements is removed: the append-only log still references it.
     * Archived variants are hidden from every list and never count as one of the product's variants.
     */
    archivedAt: timestamptz(),
    ...timestamps(),
  },
  (table) => [
    check("product_variants_price_positive", sql`${table.priceAmount} > 0`),
    check("product_variants_stock_not_negative", sql`${table.stock} >= 0`),
    check("product_variants_sku_not_empty", sql`${table.sku} <> ''`),
    check("product_variants_position_not_negative", sql`${table.position} >= 0`),
    index().on(table.productId),
    uniqueIndex("product_variants_live_sku_unique")
      .on(table.sku)
      .where(sql`${table.archivedAt} IS NULL`),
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

// ---------------------------------------------------------------------------------------------
// Add-on groups (ADR-0017): accessories a product offers, such as "Bed" or "Gift box".

/**
 * A group of add-on choices on a product, edited with the product and covered by its `version`.
 * A customer picks up to `maxChoices` different choices, each up to `maxQuantity` times.
 */
export const productAddonGroups = snakeCase.table(
  "product_addon_groups",
  {
    id: id(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    /** Display order among the product's groups. */
    position: integer().notNull().default(0),
    /** How many different choices can be picked; may exceed the choices there are today. */
    maxChoices: integer().notNull().default(1),
    /** How many of one choice can be picked. */
    maxQuantity: integer().notNull().default(1),
    /** Whether at least one choice must be picked. */
    required: boolean().notNull().default(false),
    ...timestamps(),
  },
  (table) => [
    check("product_addon_groups_position_not_negative", sql`${table.position} >= 0`),
    check("product_addon_groups_max_choices_positive", sql`${table.maxChoices} >= 1`),
    check("product_addon_groups_max_quantity_positive", sql`${table.maxQuantity} >= 1`),
    index().on(table.productId),
  ],
);

/** The group's label in one locale, e.g. "Legowisko". */
export const productAddonGroupTranslations = snakeCase.table(
  "product_addon_group_translations",
  {
    groupId: uuid().notNull(),
    locale: localeEnum().notNull(),
    label: text().notNull(),
    ...timestamps(),
  },
  (table) => [
    primaryKey({ columns: [table.groupId, table.locale] }),
    // Named here: the generated name is longer than PostgreSQL allows, so Drizzle would hash it.
    foreignKey({
      name: "product_addon_group_translations_group_id_fkey",
      columns: [table.groupId],
      foreignColumns: [productAddonGroups.id],
    }).onDelete("cascade"),
    check("product_addon_group_translations_label_not_empty", sql`${table.label} <> ''`),
  ],
);

/**
 * One choice of a group: a variant of an accessory, e.g. "Legowisko szare". Its price and stock are
 * the variant's own, shared by every product that offers it. A variant that is offered cannot be
 * deleted; remove the choice first.
 */
export const productAddonChoices = snakeCase.table(
  "product_addon_choices",
  {
    id: id(),
    groupId: uuid()
      .notNull()
      .references(() => productAddonGroups.id, { onDelete: "cascade" }),
    variantId: uuid()
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict" }),
    /** Display order among the group's choices. */
    position: integer().notNull().default(0),
    ...timestamps(),
  },
  (table) => [
    unique().on(table.groupId, table.variantId),
    check("product_addon_choices_position_not_negative", sql`${table.position} >= 0`),
    index().on(table.variantId),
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
    /** Only text a person wrote; what the system does is told by `reason`. */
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
