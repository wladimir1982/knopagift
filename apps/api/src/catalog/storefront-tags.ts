// The cache tags a catalog write affects (ADR-0002). Services collect them inside the transaction,
// before and after the write, so a renamed slug or a changed category refreshes both pages.
import { cacheTags } from "@knopagift/contracts";
import { and, eq, inArray } from "drizzle-orm";
import type { Transaction } from "../db/database.tokens";
import {
  categories,
  categoryTranslations,
  collectionTranslations,
  productAddonChoices,
  productAddonGroups,
  productCollections,
  products,
  productVariants,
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
 * storefront never shows the others, so editing a draft refreshes nothing. An accessory has no page:
 * it affects the pages of the products that offer it (ADR-0017).
 */
export async function productTags(tx: Transaction, productId: string): Promise<string[]> {
  const [product] = await tx
    .select({ kind: products.kind, status: products.status, categoryId: products.categoryId })
    .from(products)
    .where(eq(products.id, productId));
  if (product?.status !== "published") return [];
  if (product.kind === "accessory") return offeringProductTags(tx, productId);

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

/** The pages of the published products that offer the accessory, archived variants included. */
async function offeringProductTags(tx: Transaction, accessoryId: string): Promise<string[]> {
  const offering = await tx
    .selectDistinct({ id: products.id })
    .from(productVariants)
    .innerJoin(productAddonChoices, eq(productAddonChoices.variantId, productVariants.id))
    .innerJoin(productAddonGroups, eq(productAddonGroups.id, productAddonChoices.groupId))
    .innerJoin(products, eq(products.id, productAddonGroups.productId))
    .where(and(eq(productVariants.productId, accessoryId), eq(products.status, "published")));
  return offering.map(({ id }) => cacheTags.product(id));
}

export function addTags(tags: Set<string>, added: readonly string[]): void {
  for (const tag of added) tags.add(tag);
}
