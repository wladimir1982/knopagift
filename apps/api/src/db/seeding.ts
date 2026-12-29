// Local catalog seed (#53): clearly fake placeholders, never real product facts (CLAUDE.md, rule 8).
// The command line is src/db/seed.ts; this file holds the data and the safety checks.
import { LOCALES, type Availability, type ProductStatus } from "@knopagift/contracts";
import { sql } from "drizzle-orm";
import { adjustStock } from "../catalog/stock.repository";
import type { Database, Transaction } from "./database.tokens";
import {
  categories,
  categoryTranslations,
  collections,
  collectionTranslations,
  productCollections,
  products,
  productTranslations,
  productVariants,
  productVariantTranslations,
} from "./schema";

/**
 * Every catalog table, in the order TRUNCATE accepts. No CASCADE: if a table outside the catalog
 * (orders, for example) references one of these, the reset fails instead of emptying that table too.
 * TRUNCATE also skips the row triggers that keep stock_movements append-only.
 */
const CATALOG_TABLES = [
  "product_media_files",
  "product_media_sources",
  "product_media_addon_choices",
  "product_media_translations",
  "product_media",
  "product_addon_choices",
  "product_addon_group_translations",
  "product_addon_groups",
  "stock_movements",
  "product_variant_translations",
  "product_variants",
  "product_collections",
  "product_translations",
  "products",
  "collection_translations",
  "collections",
  "category_translations",
  "categories",
] as const;

/** Hosts a reset may empty: the local Docker Compose database only. */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

export interface SeedOptions {
  /** Empty the catalog tables first. Only for a local database. */
  reset: boolean;
}

/**
 * Throws when seeding must not run: never with NODE_ENV=production, and a reset only against
 * localhost or 127.0.0.1. Messages never repeat the URL: it contains the password.
 */
export function assertSeedAllowed(
  options: SeedOptions,
  databaseUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (env.NODE_ENV === "production") {
    throw new Error("The seed never runs with NODE_ENV=production");
  }
  if (options.reset && !LOCAL_HOSTS.has(new URL(databaseUrl).hostname)) {
    throw new Error("--reset only runs against a local database (localhost or 127.0.0.1)");
  }
}

/** Reads the command line: no arguments, or `--reset`. */
export function parseSeedArguments(args: readonly string[]): SeedOptions {
  // `pnpm --filter api db:seed -- --reset` passes the separator through; turbo does not.
  const unknown = args.filter((arg) => arg !== "--reset" && arg !== "--");
  if (unknown.length > 0) throw new Error(`Unknown argument: ${unknown.join(" ")}`);
  return { reset: args.includes("--reset") };
}

export interface SeedSummary {
  categories: number;
  collections: number;
  products: number;
  variants: number;
}

/**
 * Fills the catalog with placeholders in one transaction. Refuses when the catalog already has
 * data, unless `reset` empties it first. Call `assertSeedAllowed` before.
 */
export async function seedCatalog(db: Database, options: SeedOptions): Promise<SeedSummary> {
  return db.transaction(async (tx) => {
    if (options.reset) {
      await tx.execute(sql.raw(`TRUNCATE ${CATALOG_TABLES.join(", ")}`));
    } else if (!(await catalogIsEmpty(tx))) {
      throw new Error("The catalog is not empty: run the seed with --reset to replace it");
    }
    return insertPlaceholders(tx);
  });
}

async function catalogIsEmpty(tx: Transaction): Promise<boolean> {
  const result = await tx.execute<{ empty: boolean }>(sql`
    select not exists (select from ${categories})
       and not exists (select from ${collections})
       and not exists (select from ${products}) as empty
  `);
  return result.rows[0]?.empty === true;
}

interface PlaceholderVariant {
  /** Minor units of PLN; null means "not set yet", as in an unfinished draft. */
  priceAmount: number | null;
  /** Units in stock; null when the availability does not track stock. */
  stock: number | null;
  /** Labelled variants; the default variant of a product without options has none. */
  label?: string;
}

interface PlaceholderProduct {
  status: ProductStatus;
  availability: Availability;
  leadTimeDays?: number;
  /** Index into the categories below; none for a draft. */
  category?: number;
  inCollection?: boolean;
  variants: PlaceholderVariant[];
}

/** One of every availability and status, so storefront and admin can be tried against each. */
const PLACEHOLDER_PRODUCTS: PlaceholderProduct[] = [
  {
    status: "published",
    availability: "in_stock",
    category: 1,
    inCollection: true,
    variants: [{ priceAmount: 100, stock: 5 }],
  },
  {
    status: "published",
    availability: "in_stock",
    category: 1,
    variants: [
      { priceAmount: 150, stock: 3, label: "Test variant A" },
      { priceAmount: 200, stock: 0, label: "Test variant B" },
    ],
  },
  {
    status: "published",
    availability: "one_of_a_kind",
    category: 2,
    variants: [{ priceAmount: 250, stock: 1 }],
  },
  {
    status: "published",
    availability: "made_to_order",
    leadTimeDays: 14,
    category: 2,
    inCollection: true,
    variants: [{ priceAmount: 300, stock: null }],
  },
  {
    status: "published",
    availability: "on_request",
    category: 2,
    variants: [{ priceAmount: 400, stock: null }],
  },
  { status: "draft", availability: "in_stock", variants: [{ priceAmount: null, stock: 0 }] },
  {
    status: "hidden",
    availability: "in_stock",
    category: 0,
    variants: [{ priceAmount: 100, stock: 2 }],
  },
  {
    status: "archived",
    availability: "in_stock",
    category: 0,
    variants: [{ priceAmount: 100, stock: 0 }],
  },
];

/** Name, slug and texts in every locale, marked with the locale so a wrong fallback is visible. */
function pageTranslations(name: string) {
  const slug = name.toLowerCase().replaceAll(".", "-").replaceAll(" ", "-");
  return LOCALES.map((locale) => ({
    locale,
    name: `${name} [${locale}]`,
    slug,
    description: `Placeholder description of ${name.toLowerCase()} [${locale}].`,
    seoTitle: `${name} [${locale}]`,
    seoDescription: `Placeholder SEO description [${locale}].`,
  }));
}

async function insertPlaceholders(tx: Transaction): Promise<SeedSummary> {
  // Categories: "Test category 1" with the subcategory "Test category 1.1", and "Test category 2".
  const categoryIds: string[] = [];
  for (const [name, parent] of [
    ["Test category 1", undefined],
    ["Test category 1.1", 0],
    ["Test category 2", undefined],
  ] as const) {
    const [category] = await tx
      .insert(categories)
      .values({
        parentId: parent === undefined ? undefined : categoryIds[parent],
        position: categoryIds.length,
      })
      .returning({ id: categories.id });
    if (!category) throw new Error("No category was created");
    categoryIds.push(category.id);
    await tx
      .insert(categoryTranslations)
      .values(pageTranslations(name).map((row) => ({ ...row, categoryId: category.id })));
  }

  const [collection] = await tx
    .insert(collections)
    .values({ season: "test-season" })
    .returning({ id: collections.id });
  if (!collection) throw new Error("No collection was created");
  await tx
    .insert(collectionTranslations)
    .values(
      pageTranslations("Test collection 1").map((row) => ({ ...row, collectionId: collection.id })),
    );

  let variantCount = 0;
  for (const [index, placeholder] of PLACEHOLDER_PRODUCTS.entries()) {
    const [product] = await tx
      .insert(products)
      .values({
        status: placeholder.status,
        availability: placeholder.availability,
        leadTimeDays: placeholder.leadTimeDays,
        categoryId:
          placeholder.category === undefined ? undefined : categoryIds[placeholder.category],
        archivedAt: placeholder.status === "archived" ? new Date() : undefined,
      })
      .returning({ id: products.id });
    if (!product) throw new Error("No product was created");

    await tx.insert(productTranslations).values(
      pageTranslations(`Test product ${index + 1}`).map((row) => ({
        ...row,
        productId: product.id,
      })),
    );
    if (placeholder.inCollection) {
      await tx
        .insert(productCollections)
        .values({ productId: product.id, collectionId: collection.id });
    }

    for (const [position, variant] of placeholder.variants.entries()) {
      const [row] = await tx
        .insert(productVariants)
        .values({
          productId: product.id,
          priceAmount: variant.priceAmount,
          currency: "PLN",
          // Starts at 0 and is filled through adjustStock, so the movement log adds up to it.
          stock: variant.stock === null ? null : 0,
          position,
        })
        .returning({ id: productVariants.id });
      if (!row) throw new Error("No variant was created");
      variantCount += 1;

      const { label } = variant;
      if (label) {
        await tx
          .insert(productVariantTranslations)
          .values(
            LOCALES.map((locale) => ({ variantId: row.id, locale, label: `${label} [${locale}]` })),
          );
      }
      if (variant.stock) {
        const result = await adjustStock(tx, {
          variantId: row.id,
          delta: variant.stock,
        });
        if (!result.ok) throw new Error("The seed stock was not set");
      }
    }
  }

  return {
    categories: categoryIds.length,
    collections: 1,
    products: PLACEHOLDER_PRODUCTS.length,
    variants: variantCount,
  };
}
