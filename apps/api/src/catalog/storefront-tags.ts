// The cache tags a catalog write affects (ADR-0002). Services collect them inside the transaction,
// before and after the write, so a renamed slug or a changed category refreshes both pages.
import { cacheTags } from "@knopagift/contracts";
import { eq, inArray } from "drizzle-orm";
import type { Transaction } from "../db/database.tokens";
import {
  categories,
  categoryTranslations,
  collectionTranslations,
  productCollections,
  products,
} from "../db/schema";

/** The category's pages, its parent's (which lists it) and the home page. */
export async function categoryTags(tx: Transaction, categoryId: string): Promise<string[]> {
  const [category] = await tx
    .select({ parentId: categories.parentId })
    .from(categories)
    .where(eq(categories.id, categoryId));
  const ids = category?.parentId ? [categoryId, category.parentId] : [categoryId];
  const slugs = await tx
    .select({ slug: categoryTranslations.slug })
    .from(categoryTranslations)
    .where(inArray(categoryTranslations.categoryId, ids));
  return [cacheTags.home(), ...slugs.map(({ slug }) => cacheTags.category(slug))];
}

export async function collectionTags(tx: Transaction, collectionId: string): Promise<string[]> {
  const slugs = await tx
    .select({ slug: collectionTranslations.slug })
    .from(collectionTranslations)
    .where(eq(collectionTranslations.collectionId, collectionId));
  return [cacheTags.home(), ...slugs.map(({ slug }) => cacheTags.collection(slug))];
}

/**
 * The product's page and every page that lists it. Empty unless the product is published: the
 * storefront never shows the others, so editing a draft refreshes nothing.
 */
export async function productTags(tx: Transaction, productId: string): Promise<string[]> {
  const [product] = await tx
    .select({ status: products.status, categoryId: products.categoryId })
    .from(products)
    .where(eq(products.id, productId));
  if (product?.status !== "published") return [];

  const collectionSlugs = await tx
    .select({ slug: collectionTranslations.slug })
    .from(productCollections)
    .innerJoin(
      collectionTranslations,
      eq(collectionTranslations.collectionId, productCollections.collectionId),
    )
    .where(eq(productCollections.productId, productId));
  return [
    cacheTags.home(),
    cacheTags.product(productId),
    ...(product.categoryId ? await categoryTags(tx, product.categoryId) : []),
    ...collectionSlugs.map(({ slug }) => cacheTags.collection(slug)),
  ];
}

export function addTags(tags: Set<string>, added: readonly string[]): void {
  for (const tag of added) tags.add(tag);
}
