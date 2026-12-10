/**
 * Cache-tag names shared by the API (which emits them after writes) and the storefront
 * (which tags cached data with them). See ADR-0002.
 */
export const cacheTags = {
  home: () => "home",
  pricing: () => "pricing",
  product: (id: string) => `product:${id}`,
  category: (slug: string) => `category:${slug}`,
  collection: (slug: string) => `collection:${slug}`,
} as const;
