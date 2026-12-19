// Reading, locking and writing products and their variants; shared by the product and variant services.
import {
  LOCALES,
  type AdminProduct,
  type AdminProductListItem,
  type AdminProductVariant,
  type Locale,
  type ProductVariantInput,
} from "@knopagift/contracts";
import { HttpStatus } from "@nestjs/common";
import { and, eq } from "drizzle-orm";
import type { Database, Transaction } from "../db/database.tokens";
import {
  productTranslations,
  productVariants,
  productVariantTranslations,
  products,
} from "../db/schema";
import { SqlState, onSqlState } from "../db/sql-state";
import { ProblemException } from "../http/problem";
import { emptyToNull, requireFound, requireVersion } from "./edits";
import { toPageTranslations } from "./page-translations";

type ProductRow = typeof products.$inferSelect;
type VariantRow = typeof productVariants.$inferSelect & {
  translations: { locale: Locale; label: string }[];
};

/** Live variants in display order; archived ones are never shown. */
const LIVE_VARIANTS = {
  where: { archivedAt: { isNull: true } },
  orderBy: { position: "asc", id: "asc" },
  with: { translations: true },
} as const;

/**
 * Locks the product until the transaction ends. Every change of a product, its translations or its
 * variants starts here, so rules that span those tables see a state nobody else is changing.
 */
export async function lockProduct(tx: Transaction, id: string): Promise<ProductRow> {
  const [row] = await tx.select().from(products).where(eq(products.id, id)).for("update");
  return requireFound(row);
}

/** Locks the product for an edit based on `version`; an archived product must be restored first. */
export async function lockProductForEdit(
  tx: Transaction,
  id: string,
  version: number,
): Promise<ProductRow> {
  const product = requireVersion(await lockProduct(tx, id), version);
  assertNotArchived(product);
  return product;
}

export function assertNotArchived(product: Pick<ProductRow, "status">): void {
  if (product.status === "archived") {
    throw new ProblemException(HttpStatus.CONFLICT, "product_archived");
  }
}

export async function loadProduct(db: Database | Transaction, id: string): Promise<AdminProduct> {
  const row = await db.query.products.findFirst({
    where: { id },
    with: {
      translations: true,
      collections: { columns: { id: true }, orderBy: { position: "asc", id: "asc" } },
      variants: LIVE_VARIANTS,
    },
  });
  const product = requireFound(row);
  return {
    id: product.id,
    status: product.status,
    availability: product.availability,
    leadTimeDays: product.leadTimeDays,
    categoryId: product.categoryId,
    collectionIds: product.collections.map((collection) => collection.id),
    translations: toPageTranslations(product.translations),
    variants: product.variants.map(toVariant),
    archivedAt: product.archivedAt?.toISOString() ?? null,
    version: product.version,
    createdAt: product.createdAt.toISOString(),
    updatedAt: product.updatedAt.toISOString(),
  };
}

/** The products with these ids as list items, in the same order. */
export async function loadProductListItems(
  db: Database,
  ids: string[],
): Promise<AdminProductListItem[]> {
  if (ids.length === 0) return [];
  const rows = await db.query.products.findMany({
    where: { id: { in: ids } },
    with: { translations: { columns: { locale: true, name: true } }, variants: LIVE_VARIANTS },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    if (!row) return []; // Deleted since the ids were read.
    return {
      id: row.id,
      status: row.status,
      availability: row.availability,
      categoryId: row.categoryId,
      names: Object.fromEntries(row.translations.map(({ locale, name }) => [locale, name])),
      variants: row.variants.map(toVariant),
      version: row.version,
      updatedAt: row.updatedAt.toISOString(),
    };
  });
}

/** Whether the product has a translation in any locale: the admin finds it by its name. */
export async function hasTranslation(tx: Transaction, productId: string): Promise<boolean> {
  return (await tx.$count(productTranslations, eq(productTranslations.productId, productId))) > 0;
}

/**
 * Adds a variant. Its stock starts at 0 when the availability tracks stock, and is NULL otherwise;
 * after that only the stock functions change it. `skuPath` names the SKU in the request.
 */
export async function insertVariant(
  tx: Transaction,
  variant: {
    productId: string;
    position: number;
    tracksStock: boolean;
    input: ProductVariantInput;
    skuPath: string;
  },
): Promise<void> {
  const { productId, position, input } = variant;
  const [created] = await onSqlState(
    tx
      .insert(productVariants)
      .values({
        productId,
        position,
        stock: variant.tracksStock ? 0 : null,
        ...variantFields(input),
      })
      .returning({ id: productVariants.id }),
    SqlState.uniqueViolation,
    () => skuTaken(variant.skuPath),
  );
  if (!created) throw new Error("No variant was created");
  await saveLabels(tx, created.id, input.labels);
}

export async function updateVariant(
  tx: Transaction,
  variantId: string,
  input: ProductVariantInput,
): Promise<void> {
  await onSqlState(
    tx.update(productVariants).set(variantFields(input)).where(eq(productVariants.id, variantId)),
    SqlState.uniqueViolation,
    () => skuTaken("sku"),
  );
  await saveLabels(tx, variantId, input.labels);
}

function skuTaken(path: string): ProblemException {
  return new ProblemException(HttpStatus.CONFLICT, "sku_taken", undefined, [path]);
}

/** Undefined fields are left out of the statement by Drizzle, so they do not change. */
function variantFields({ sku, price }: ProductVariantInput) {
  return {
    sku: emptyToNull(sku),
    ...(price === undefined ? {} : { priceAmount: price?.amount ?? null }),
    ...(price ? { currency: price.currency } : {}),
  };
}

async function saveLabels(
  tx: Transaction,
  variantId: string,
  labels: ProductVariantInput["labels"],
): Promise<void> {
  for (const locale of LOCALES) {
    const label = labels?.[locale];
    if (label === undefined) continue;
    if (label === null) {
      await tx
        .delete(productVariantTranslations)
        .where(
          and(
            eq(productVariantTranslations.variantId, variantId),
            eq(productVariantTranslations.locale, locale),
          ),
        );
    } else {
      await tx
        .insert(productVariantTranslations)
        .values({ variantId, locale, label })
        .onConflictDoUpdate({
          target: [productVariantTranslations.variantId, productVariantTranslations.locale],
          set: { label },
        });
    }
  }
}

function toVariant(row: VariantRow): AdminProductVariant {
  return {
    id: row.id,
    sku: row.sku,
    price: row.priceAmount === null ? null : { amount: row.priceAmount, currency: row.currency },
    stock: row.stock,
    labels: Object.fromEntries(row.translations.map(({ locale, label }) => [locale, label])),
  };
}
