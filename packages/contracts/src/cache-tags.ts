/**
 * Cache-tag names shared by the API (which emits them after writes) and the storefront
 * (which tags cached data with them). See ADR-0002.
 *
 * A cached page carries the tag of every entity whose name or link it shows, not only of its main
 * one: a product page with a category breadcrumb also has `category:{slug}`. The API emits the tags
 * of the entity that changed (old and new slugs) and relies on this; it does not look for the pages
 * that mention it.
 */
export const cacheTags = {
  home: () => "home",
  pricing: () => "pricing",
  product: (id: string) => `product:${id}`,
  category: (slug: string) => `category:${slug}`,
  collection: (slug: string) => `collection:${slug}`,
} as const;
