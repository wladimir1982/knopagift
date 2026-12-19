// Admin catalog (#54): categories, collections, products and variants under /v1/admin, shared by the
// API and the admin forms (ADR-0003, ADR-0004).
//
// Updates are partial: a field that is left out does not change, and null clears it. Every update
// sends the `version` it was based on; an older one is refused with 409 `stale_version`.
import { z } from "zod";
import { AvailabilitySchema, ProductStatusSchema } from "./catalog.js";
import type { Locale } from "./locale.js";
import { CurrencySchema } from "./money.js";
import { SlugSchema, slugify } from "./slug.js";

/** One million in major units: far above any handmade product, far below PostgreSQL's integer. */
const MAX_PRICE_AMOUNT = 100_000_000;
const MAX_STOCK_DELTA = 100_000;
const MAX_LEAD_TIME_DAYS = 365;
/** A cap on lists inside one request, not a business rule. */
const MAX_ITEMS = 500;

/** The version an update is based on, from the last answer that contained the entity. */
export const VersionSchema = z.number().int().min(1).max(2_147_483_647);

/** One value per storefront locale. A new locale fails the type check here until it is added. */
function perLocale<T extends z.ZodType>(value: T) {
  return z.object({ pl: value, en: value, uk: value } satisfies Record<Locale, T>);
}

/**
 * Free text: trimmed, with composed letters, so a name pasted as `и` plus a combining mark is found
 * by a search for `й`. PostgreSQL cannot store NUL characters.
 */
function text(maxLength: number) {
  return z
    .string()
    .trim()
    .normalize("NFC")
    .max(maxLength)
    .refine((value) => !value.includes("\0"), "Must not contain NUL characters");
}

// ---------------------------------------------------------------------------------------------
// Translations: name, slug and texts of a category, collection or product in one locale

const NameSchema = text(200).min(1);

export const PageTranslationSchema = z.object({
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  seoTitle: z.string().nullable(),
  seoDescription: z.string().nullable(),
});

export type PageTranslation = z.infer<typeof PageTranslationSchema>;

/**
 * The translation of one locale; texts left out do not change. Without a `slug` the API keeps the
 * current one, or makes a free one from the name for a new translation. Empty texts become null.
 */
export const PageTranslationInputSchema = z
  .object({
    name: NameSchema,
    slug: SlugSchema.optional(),
    description: text(10_000).nullish(),
    seoTitle: text(200).nullish(),
    seoDescription: text(500).nullish(),
  })
  .refine((translation) => translation.slug !== undefined || slugify(translation.name) !== "", {
    path: ["slug"],
    message: "No slug can be made from this name: enter one",
  });

export type PageTranslationInput = z.infer<typeof PageTranslationInputSchema>;

export const PageTranslationsSchema = perLocale(PageTranslationSchema.optional());

export type PageTranslations = z.infer<typeof PageTranslationsSchema>;

/** Locales left out do not change; null removes a translation. */
const PageTranslationChangesSchema = perLocale(PageTranslationInputSchema.nullish());

export type PageTranslationChanges = z.infer<typeof PageTranslationChangesSchema>;

/** Categories and collections have no draft state, so they always have a Polish translation. */
const PublicTranslationsInputSchema = perLocale(PageTranslationInputSchema.optional()).extend({
  pl: PageTranslationInputSchema,
});

const PublicTranslationChangesSchema = PageTranslationChangesSchema.extend({
  pl: PageTranslationInputSchema.optional(),
});

/** A new order: every id of the list, each once, in display order. */
const OrderedIdsSchema = z.array(z.uuid()).min(1).max(MAX_ITEMS);

// ---------------------------------------------------------------------------------------------
// Categories

export const AdminCategorySchema = z.object({
  id: z.uuid(),
  /** Null for a top-level category. At most two levels. */
  parentId: z.uuid().nullable(),
  /** Display order among siblings. */
  position: z.number().int(),
  translations: PageTranslationsSchema,
  version: VersionSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type AdminCategory = z.infer<typeof AdminCategorySchema>;

/** Every category, siblings in display order; the admin builds the tree from `parentId`. */
export const AdminCategoryListResponseSchema = z.object({ items: z.array(AdminCategorySchema) });

export type AdminCategoryListResponse = z.infer<typeof AdminCategoryListResponseSchema>;

/** A new category goes to the end of its siblings. */
export const CreateCategoryRequestSchema = z.object({
  parentId: z.uuid().nullish(),
  translations: PublicTranslationsInputSchema,
});

export type CreateCategoryRequest = z.infer<typeof CreateCategoryRequestSchema>;

export const UpdateCategoryRequestSchema = z.object({
  version: VersionSchema,
  parentId: z.uuid().nullish(),
  translations: PublicTranslationChangesSchema.optional(),
});

export type UpdateCategoryRequest = z.infer<typeof UpdateCategoryRequestSchema>;

/** The order of all subcategories of one parent, or of the top level (`parentId: null`). */
export const ReorderCategoriesRequestSchema = z.object({
  parentId: z.uuid().nullable(),
  ids: OrderedIdsSchema,
});

export type ReorderCategoriesRequest = z.infer<typeof ReorderCategoriesRequestSchema>;

// ---------------------------------------------------------------------------------------------
// Collections

export const AdminCollectionSchema = z.object({
  id: z.uuid(),
  /** Internal label, e.g. "christmas-2026"; not shown to customers. */
  season: z.string().nullable(),
  /** The storefront shows the collection from this moment; null means "already". */
  activeFrom: z.iso.datetime().nullable(),
  /** … until this moment; null means "no end". */
  activeTo: z.iso.datetime().nullable(),
  position: z.number().int(),
  translations: PageTranslationsSchema,
  version: VersionSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type AdminCollection = z.infer<typeof AdminCollectionSchema>;

export const AdminCollectionListResponseSchema = z.object({
  items: z.array(AdminCollectionSchema),
});

export type AdminCollectionListResponse = z.infer<typeof AdminCollectionListResponseSchema>;

/** A sane range: ISO 8601 also allows the year 0000, which PostgreSQL does not. */
const ActiveDateSchema = z.iso
  .datetime()
  .refine((value) => value >= "2000" && value < "2100", "Must be between 2000 and 2099");

const CollectionFieldsSchema = z.object({
  season: text(100).nullish(),
  activeFrom: ActiveDateSchema.nullish(),
  activeTo: ActiveDateSchema.nullish(),
});

/** Both ends in one request; the API also checks an end against the stored other one. */
function hasActiveRange(value: z.infer<typeof CollectionFieldsSchema>): boolean {
  return (
    !value.activeFrom ||
    !value.activeTo ||
    new Date(value.activeFrom).getTime() < new Date(value.activeTo).getTime()
  );
}

const ACTIVE_RANGE_ISSUE = { path: ["activeTo"], message: "Must be after activeFrom" };

/** A new collection goes to the end of the list. */
export const CreateCollectionRequestSchema = CollectionFieldsSchema.extend({
  translations: PublicTranslationsInputSchema,
}).refine(hasActiveRange, ACTIVE_RANGE_ISSUE);

export type CreateCollectionRequest = z.infer<typeof CreateCollectionRequestSchema>;

export const UpdateCollectionRequestSchema = CollectionFieldsSchema.extend({
  version: VersionSchema,
  translations: PublicTranslationChangesSchema.optional(),
}).refine(hasActiveRange, ACTIVE_RANGE_ISSUE);

export type UpdateCollectionRequest = z.infer<typeof UpdateCollectionRequestSchema>;

export const ReorderCollectionsRequestSchema = z.object({ ids: OrderedIdsSchema });

export type ReorderCollectionsRequest = z.infer<typeof ReorderCollectionsRequestSchema>;

// ---------------------------------------------------------------------------------------------
// Variants

/** A variant's price. "Not set yet" is null, never zero. */
export const PriceSchema = z.object({
  amount: z.number().int().min(1).max(MAX_PRICE_AMOUNT),
  currency: CurrencySchema,
});

export type Price = z.infer<typeof PriceSchema>;

const VariantLabelSchema = text(100).min(1);

export const AdminProductVariantSchema = z.object({
  id: z.uuid(),
  sku: z.string().nullable(),
  price: PriceSchema.nullable(),
  /** Units in stock; null when the product's availability does not track stock. */
  stock: z.number().int().nullable(),
  /** What tells the variant apart, e.g. "Red, M"; empty for a product without options. */
  labels: perLocale(z.string().optional()),
});

export type AdminProductVariant = z.infer<typeof AdminProductVariantSchema>;

/** Stock is not here on purpose: it changes only through stock adjustments. */
export const ProductVariantInputSchema = z.object({
  sku: text(64).nullish(),
  price: PriceSchema.nullish(),
  /** Locales left out do not change; null removes a label. */
  labels: perLocale(VariantLabelSchema.nullish()).optional(),
});

export type ProductVariantInput = z.infer<typeof ProductVariantInputSchema>;

/** `version` is the product's: it covers its variants. */
export const CreateProductVariantRequestSchema = ProductVariantInputSchema.extend({
  version: VersionSchema,
});

export type CreateProductVariantRequest = z.infer<typeof CreateProductVariantRequestSchema>;

export const UpdateProductVariantRequestSchema = CreateProductVariantRequestSchema;

export type UpdateProductVariantRequest = z.infer<typeof UpdateProductVariantRequestSchema>;

export const ReorderProductVariantsRequestSchema = z.object({
  version: VersionSchema,
  ids: OrderedIdsSchema,
});

export type ReorderProductVariantsRequest = z.infer<typeof ReorderProductVariantsRequestSchema>;

/** The product's version, in the query string because DELETE has no body. */
export const RemoveProductVariantQuerySchema = z.object({
  version: z.coerce.number().pipe(VersionSchema),
});

export type RemoveProductVariantQuery = z.infer<typeof RemoveProductVariantQuerySchema>;

/**
 * A manual stock correction: positive adds units, negative removes them. It needs no version: it is
 * a change, not a new value, so two of them never overwrite each other.
 */
export const StockAdjustmentRequestSchema = z.object({
  delta: z
    .number()
    .int()
    .min(-MAX_STOCK_DELTA)
    .max(MAX_STOCK_DELTA)
    .refine((delta) => delta !== 0, "Must not be zero"),
  note: text(500).min(1),
});

export type StockAdjustmentRequest = z.infer<typeof StockAdjustmentRequestSchema>;

export const StockAdjustmentResponseSchema = z.object({
  variantId: z.uuid(),
  /** Units in stock after the adjustment. */
  stock: z.number().int(),
});

export type StockAdjustmentResponse = z.infer<typeof StockAdjustmentResponseSchema>;

// ---------------------------------------------------------------------------------------------
// Products

export const AdminProductSchema = z.object({
  id: z.uuid(),
  status: ProductStatusSchema,
  availability: AvailabilitySchema,
  /** Days to make the product; only for `made_to_order`. */
  leadTimeDays: z.number().int().nullable(),
  categoryId: z.uuid().nullable(),
  collectionIds: z.array(z.uuid()),
  translations: PageTranslationsSchema,
  /** Live variants in display order; a product without options has one, without labels. */
  variants: z.array(AdminProductVariantSchema),
  archivedAt: z.iso.datetime().nullable(),
  /** Covers translations, collections and variants, but not stock: a sale never makes it stale. */
  version: VersionSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type AdminProduct = z.infer<typeof AdminProductSchema>;

const LeadTimeDaysSchema = z.number().int().min(1).max(MAX_LEAD_TIME_DAYS);

/**
 * Creates a draft, so almost everything can be filled in later; one name is enough to find it. A
 * `one_of_a_kind` product takes one variant at most.
 */
export const CreateProductRequestSchema = z.object({
  availability: AvailabilitySchema,
  /** Kept only when the availability is `made_to_order`. */
  leadTimeDays: LeadTimeDaysSchema.nullish(),
  categoryId: z.uuid().nullish(),
  collectionIds: z.array(z.uuid()).max(MAX_ITEMS).optional(),
  translations: perLocale(PageTranslationInputSchema.optional()).refine(
    (translations) => Object.values(translations).some((translation) => translation !== undefined),
    "At least one translation is required",
  ),
  /** Without variants the product gets one default variant, whose price is not set yet. */
  variants: z.array(ProductVariantInputSchema).min(1).max(100).optional(),
});

export type CreateProductRequest = z.infer<typeof CreateProductRequestSchema>;

/**
 * Changing the availability to one that does not track stock writes the remaining units off;
 * changing it back starts from 0. Changing it to `one_of_a_kind` needs a single variant with at most
 * one unit in stock.
 */
export const UpdateProductRequestSchema = z.object({
  version: VersionSchema,
  availability: AvailabilitySchema.optional(),
  /** Kept only when the availability is `made_to_order`. */
  leadTimeDays: LeadTimeDaysSchema.nullish(),
  categoryId: z.uuid().nullish(),
  /** Replaces the whole set. */
  collectionIds: z.array(z.uuid()).max(MAX_ITEMS).optional(),
  translations: PageTranslationChangesSchema.optional(),
});

export type UpdateProductRequest = z.infer<typeof UpdateProductRequestSchema>;

/** Publish, hide, archive and restore. */
export const ProductLifecycleRequestSchema = z.object({ version: VersionSchema });

export type ProductLifecycleRequest = z.infer<typeof ProductLifecycleRequestSchema>;

export const DEFAULT_PAGE_SIZE = 24;

/** Query strings carry text, so numbers are coerced; filters that are left out match everything. */
export const AdminProductListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(DEFAULT_PAGE_SIZE),
  status: ProductStatusSchema.optional(),
  availability: AvailabilitySchema.optional(),
  /** Products of the category and of its subcategories. */
  categoryId: z.uuid().optional(),
  collectionId: z.uuid().optional(),
  /** Part of the name in any locale; case and diacritics are ignored. */
  search: text(100).optional(),
});

export type AdminProductListQuery = z.infer<typeof AdminProductListQuerySchema>;

export const AdminProductListItemSchema = AdminProductSchema.pick({
  id: true,
  status: true,
  availability: true,
  categoryId: true,
  variants: true,
  version: true,
  updatedAt: true,
}).extend({ names: perLocale(z.string().optional()) });

export type AdminProductListItem = z.infer<typeof AdminProductListItemSchema>;

/** Most recently changed first. */
export const AdminProductListResponseSchema = z.object({
  items: z.array(AdminProductListItemSchema),
  page: z.number().int(),
  limit: z.number().int(),
  total: z.number().int(),
});

export type AdminProductListResponse = z.infer<typeof AdminProductListResponseSchema>;
