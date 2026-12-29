// Relations for Drizzle's relational queries (`db.query.products.findMany({ with: … })`). They
// describe joins for TypeScript only; foreign keys live in the schema and its migrations.
import { defineRelations } from "drizzle-orm";
import * as schema from "./schema";

export const relations = defineRelations(schema, (r) => ({
  categories: {
    parent: r.one.categories({
      from: r.categories.parentId,
      to: r.categories.id,
      alias: "category_parent",
    }),
    children: r.many.categories({
      from: r.categories.id,
      to: r.categories.parentId,
      alias: "category_parent",
    }),
    translations: r.many.categoryTranslations({
      from: r.categories.id,
      to: r.categoryTranslations.categoryId,
    }),
    products: r.many.products({ from: r.categories.id, to: r.products.categoryId }),
  },
  categoryTranslations: {
    category: r.one.categories({
      from: r.categoryTranslations.categoryId,
      to: r.categories.id,
      optional: false,
    }),
  },
  collections: {
    translations: r.many.collectionTranslations({
      from: r.collections.id,
      to: r.collectionTranslations.collectionId,
    }),
    products: r.many.products({
      from: r.collections.id.through(r.productCollections.collectionId),
      to: r.products.id.through(r.productCollections.productId),
    }),
  },
  collectionTranslations: {
    collection: r.one.collections({
      from: r.collectionTranslations.collectionId,
      to: r.collections.id,
      optional: false,
    }),
  },
  products: {
    category: r.one.categories({ from: r.products.categoryId, to: r.categories.id }),
    translations: r.many.productTranslations({
      from: r.products.id,
      to: r.productTranslations.productId,
    }),
    variants: r.many.productVariants({ from: r.products.id, to: r.productVariants.productId }),
    addonGroups: r.many.productAddonGroups({
      from: r.products.id,
      to: r.productAddonGroups.productId,
    }),
    media: r.many.productMedia({ from: r.products.id, to: r.productMedia.productId }),
    collections: r.many.collections({
      from: r.products.id.through(r.productCollections.productId),
      to: r.collections.id.through(r.productCollections.collectionId),
    }),
  },
  productTranslations: {
    product: r.one.products({
      from: r.productTranslations.productId,
      to: r.products.id,
      optional: false,
    }),
  },
  productVariants: {
    product: r.one.products({
      from: r.productVariants.productId,
      to: r.products.id,
      optional: false,
    }),
    translations: r.many.productVariantTranslations({
      from: r.productVariants.id,
      to: r.productVariantTranslations.variantId,
    }),
    stockMovements: r.many.stockMovements({
      from: r.productVariants.id,
      to: r.stockMovements.variantId,
    }),
    addonChoices: r.many.productAddonChoices({
      from: r.productVariants.id,
      to: r.productAddonChoices.variantId,
    }),
  },
  productAddonGroups: {
    product: r.one.products({
      from: r.productAddonGroups.productId,
      to: r.products.id,
      optional: false,
    }),
    translations: r.many.productAddonGroupTranslations({
      from: r.productAddonGroups.id,
      to: r.productAddonGroupTranslations.groupId,
    }),
    choices: r.many.productAddonChoices({
      from: r.productAddonGroups.id,
      to: r.productAddonChoices.groupId,
    }),
  },
  productAddonGroupTranslations: {
    group: r.one.productAddonGroups({
      from: r.productAddonGroupTranslations.groupId,
      to: r.productAddonGroups.id,
      optional: false,
    }),
  },
  productAddonChoices: {
    group: r.one.productAddonGroups({
      from: r.productAddonChoices.groupId,
      to: r.productAddonGroups.id,
      optional: false,
    }),
    variant: r.one.productVariants({
      from: r.productAddonChoices.variantId,
      to: r.productVariants.id,
      optional: false,
    }),
  },
  productVariantTranslations: {
    variant: r.one.productVariants({
      from: r.productVariantTranslations.variantId,
      to: r.productVariants.id,
      optional: false,
    }),
  },
  productMedia: {
    product: r.one.products({ from: r.productMedia.productId, to: r.products.id }),
    variant: r.one.productVariants({
      from: r.productMedia.variantId,
      to: r.productVariants.id,
    }),
    translations: r.many.productMediaTranslations({
      from: r.productMedia.id,
      to: r.productMediaTranslations.mediaId,
    }),
    addonChoices: r.many.productMediaAddonChoices({
      from: r.productMedia.id,
      to: r.productMediaAddonChoices.mediaId,
    }),
    sources: r.many.productMediaSources({
      from: r.productMedia.id,
      to: r.productMediaSources.mediaId,
    }),
    files: r.many.productMediaFiles({
      from: r.productMedia.id,
      to: r.productMediaFiles.mediaId,
    }),
  },
  stockMovements: {
    variant: r.one.productVariants({
      from: r.stockMovements.variantId,
      to: r.productVariants.id,
      optional: false,
    }),
  },
  admins: {
    passkeys: r.many.adminPasskeys({ from: r.admins.id, to: r.adminPasskeys.adminId }),
    sessions: r.many.adminSessions({ from: r.admins.id, to: r.adminSessions.adminId }),
  },
  adminPasskeys: {
    admin: r.one.admins({ from: r.adminPasskeys.adminId, to: r.admins.id, optional: false }),
  },
  adminSessions: {
    admin: r.one.admins({ from: r.adminSessions.adminId, to: r.admins.id, optional: false }),
  },
}));
