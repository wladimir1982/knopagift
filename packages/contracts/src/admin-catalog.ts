// Admin catalog (#54): categories, collections, products and variants under /v1/admin, shared by the
// API and the admin forms (ADR-0003, ADR-0004).
//
// Updates are partial: a field that is left out does not change, and null clears it. Every update
// sends the `version` it was based on; an older one is refused with 409 `stale_version`.
import { z } from "zod";
import { AvailabilitySchema, ProductKindSchema, ProductStatusSchema } from "./catalog.js";
import type { Locale } from "./locale.js";
import { parseMarkdown, type MarkdownError } from "./markdown.js";
import { CurrencySchema } from "./money.js";
import { SlugSchema, slugify } from "./slug.js";

/** One million in major units: far above any handmade product, far below PostgreSQL's integer. */
const MAX_PRICE_AMOUNT = 100_000_000;
const MAX_STOCK_DELTA = 100_000;
const MAX_LEAD_TIME_DAYS = 365;
/** A cap on lists inside one request, not a business rule. */
const MAX_ITEMS = 500;
/** Caps against typing mistakes, far above any real group ("3 beds, 3 of each"). */
const MAX_ADDON_LIMIT = 100;
/** Three locales of descriptions and stories must fit the API's JSON body limit. */
const MAX_MARKDOWN_LENGTH = 10_000;

/** The version an update is based on, from the last answer that contained the entity. */
export const VersionSchema = z.number().int().min(1).max(2_147_483_647);

/** One value per storefront locale. A new locale fails the type check here until it is added. */
export function perLocale<T extends z.ZodType>(value: T) {
  return z.object({ pl: value, en: value, uk: value } satisfies Record<Locale, T>);
}

/**
 * Free text: trimmed, with composed letters, so a name pasted as `и` plus a combining mark is found
 * by a search for `й`. PostgreSQL cannot store NUL characters.
 */
export function text(maxLength: number) {
  return z
    .string()
    .trim()
    .normalize("NFC")
    .max(maxLength)
    .refine((value) => !value.includes("\0"), "Must not contain NUL characters");
}

/** The `params` of a refused Markdown text's issue: the admin shows its own message for them. */
export interface MarkdownIssueParams {
  markdown: MarkdownError;
}

/**
 * Text in the Markdown subset of src/markdown.ts. Only blank lines before it and white space after
 * it are cut: the indentation of the first line matters to a list.
 */
const MarkdownTextSchema = z
  .string()
  .overwrite((value) =>
    value
      .trimEnd()
      .replace(/^(?:[^\S\n]*\n)+/, "")
      .normalize("NFC"),
  )
  .max(MAX_MARKDOWN_LENGTH)
  .refine((value) => !value.includes("\0"), "Must not contain NUL characters")
  .superRefine((value, context) => {
    // Zod goes on after a failed `max`; do not parse what is refused already.
    if (value.length > MAX_MARKDOWN_LENGTH) return;
    const result = parseMarkdown(value);
    if (result.ok) return;
    const { reason, line } = result.error;
    context.addIssue({
      code: "custom",
      message: `Line ${line}: only paragraphs, **bold**, *italic* and simple lists are allowed (${reason})`,
      params: { markdown: result.error } satisfies MarkdownIssueParams,
    });
  });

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

const PageTranslationFieldsSchema = z.object({
  name: NameSchema,
  slug: SlugSchema.optional(),
  description: text(10_000).nullish(),
  seoTitle: text(200).nullish(),
  seoDescription: text(500).nullish(),
});

function hasSlug(translation: { name: string; slug?: string | undefined }): boolean {
  return translation.slug !== undefined || slugify(translation.name) !== "";
}

const SLUG_ISSUE = {
  path: ["slug"],
  message: "No slug can be made from this name: enter one",
};

/**
 * The translation of one locale; texts left out do not change. Without a `slug` the API keeps the
 * current one, or makes a free one from the name for a new translation. Empty texts become null.
 */
export const PageTranslationInputSchema = PageTranslationFieldsSchema.refine(hasSlug, SLUG_ISSUE);

export type PageTranslationInput = z.infer<typeof PageTranslationInputSchema>;

export const PageTranslationsSchema = perLocale(PageTranslationSchema.optional());

export type PageTranslations = z.infer<typeof PageTranslationsSchema>;

/** Locales left out do not change; null removes a translation. */
const PageTranslationChangesSchema = perLocale(PageTranslationInputSchema.nullish());

export type PageTranslationChanges = z.infer<typeof PageTranslationChangesSchema>;

/** A product's translation also has a story; it and the description are Markdown (ADR-0017). */
export const ProductTranslationSchema = PageTranslationSchema.extend({
  /** Shown in its own section of the product page; null means none. */
  story: z.string().nullable(),
});

export type ProductTranslation = z.infer<typeof ProductTranslationSchema>;

export const ProductTranslationInputSchema = PageTranslationFieldsSchema.extend({
  description: MarkdownTextSchema.nullish(),
  story: MarkdownTextSchema.nullish(),
}).refine(hasSlug, SLUG_ISSUE);

export type ProductTranslationInput = z.infer<typeof ProductTranslationInputSchema>;

export const ProductTranslationsSchema = perLocale(ProductTranslationSchema.optional());

export type ProductTranslations = z.infer<typeof ProductTranslationsSchema>;

const ProductTranslationChangesSchema = perLocale(ProductTranslationInputSchema.nullish());

export type ProductTranslationChanges = z.infer<typeof ProductTranslationChangesSchema>;

/** Categories and collections have no draft state, so they always have a Polish translation. */
const PublicTranslationsInputSchema = perLocale(PageTranslationInputSchema.optional()).extend({
  pl: PageTranslationInputSchema,
});

const PublicTranslationChangesSchema = PageTranslationChangesSchema.extend({
  pl: PageTranslationInputSchema.optional(),
});

/** A new order: every id of the list, each once, in display order. */
export const OrderedIdsSchema = z.array(z.uuid()).min(1).max(MAX_ITEMS);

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

const LabelSchema = text(100).min(1);

/** Locales left out do not change; null removes a label. */
const LabelChangesSchema = perLocale(LabelSchema.nullish());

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
  labels: LabelChangesSchema.optional(),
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
// Add-on groups (ADR-0017): the accessories a product offers, such as "Bed" or "Gift box"

/** One choice of a group: a variant of an accessory, with that variant's own price. */
export const AdminAddonChoiceSchema = z.object({
  /** Kept as long as the group offers the variant. */
  id: z.uuid(),
  variantId: z.uuid(),
  /** The accessory the variant belongs to. */
  accessoryId: z.uuid(),
  accessoryNames: perLocale(z.string().optional()),
  variantLabels: perLocale(z.string().optional()),
  price: PriceSchema.nullable(),
  /**
   * Whether customers see the choice: its accessory is published and its variant is priced and not
   * archived. A choice that is only out of stock stays visible, as unavailable.
   */
  offered: z.boolean(),
});

export type AdminAddonChoice = z.infer<typeof AdminAddonChoiceSchema>;

export const AdminAddonGroupSchema = z.object({
  id: z.uuid(),
  labels: perLocale(z.string().optional()),
  /** How many different choices a customer can pick; may exceed the choices there are today. */
  maxChoices: z.number().int(),
  /** How many of one choice a customer can pick. */
  maxQuantity: z.number().int(),
  /** Whether at least one choice must be picked. */
  required: z.boolean(),
  /** In display order. */
  choices: z.array(AdminAddonChoiceSchema),
});

export type AdminAddonGroup = z.infer<typeof AdminAddonGroupSchema>;

const AddonLimitSchema = z.number().int().min(1).max(MAX_ADDON_LIMIT);

/**
 * `version` is the product's: it covers its add-on groups. A group without all its labels or choices
 * is fine in a draft; a published or hidden product must stay publishable.
 */
export const UpdateAddonGroupRequestSchema = z.object({
  version: VersionSchema,
  labels: LabelChangesSchema.optional(),
  maxChoices: AddonLimitSchema.optional(),
  maxQuantity: AddonLimitSchema.optional(),
  required: z.boolean().optional(),
  /** The accessory variants on offer, in display order. Replaces the whole list. */
  variantIds: z.array(z.uuid()).max(MAX_ITEMS).optional(),
});

export type UpdateAddonGroupRequest = z.infer<typeof UpdateAddonGroupRequestSchema>;

/** A new group goes after the others. By default one unit of one choice, and not required. */
export const CreateAddonGroupRequestSchema = UpdateAddonGroupRequestSchema;

export type CreateAddonGroupRequest = z.infer<typeof CreateAddonGroupRequestSchema>;

export const ReorderAddonGroupsRequestSchema = ReorderProductVariantsRequestSchema;

export type ReorderAddonGroupsRequest = z.infer<typeof ReorderAddonGroupsRequestSchema>;

/** The product's version, in the query string because DELETE has no body. */
export const RemoveAddonGroupQuerySchema = RemoveProductVariantQuerySchema;

export type RemoveAddonGroupQuery = z.infer<typeof RemoveAddonGroupQuerySchema>;

// ---------------------------------------------------------------------------------------------
// Products

export const AdminProductSchema = z.object({
  id: z.uuid(),
  /** Set when the product is created and never changed. */
  kind: ProductKindSchema,
  status: ProductStatusSchema,
  availability: AvailabilitySchema,
  /** Days to make the product; only for `made_to_order`. */
  leadTimeDays: z.number().int().nullable(),
  categoryId: z.uuid().nullable(),
  collectionIds: z.array(z.uuid()),
  translations: ProductTranslationsSchema,
  /** Live variants in display order; a product without options has one, without labels. */
  variants: z.array(AdminProductVariantSchema),
  /** In display order; an accessory has none. */
  addonGroups: z.array(AdminAddonGroupSchema),
  archivedAt: z.iso.datetime().nullable(),
  /** Covers translations, collections, variants and add-on groups, but not stock: a sale never makes it stale. */
  version: VersionSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type AdminProduct = z.infer<typeof AdminProductSchema>;

const LeadTimeDaysSchema = z.number().int().min(1).max(MAX_LEAD_TIME_DAYS);

/**
 * Creates a draft, so almost everything can be filled in later; one name is enough to find it. A
 * `one_of_a_kind` product takes one variant at most. An accessory is `in_stock` or `made_to_order`
 * and belongs to no collections.
 */
export const CreateProductRequestSchema = z.object({
  kind: ProductKindSchema.default("product"),
  availability: AvailabilitySchema,
  /** Kept only when the availability is `made_to_order`. */
  leadTimeDays: LeadTimeDaysSchema.nullish(),
  categoryId: z.uuid().nullish(),
  collectionIds: z.array(z.uuid()).max(MAX_ITEMS).optional(),
  translations: perLocale(ProductTranslationInputSchema.optional()).refine(
    (translations) => Object.values(translations).some((translation) => translation !== undefined),
    "At least one translation is required",
  ),
  /** Without variants the product gets one default variant, whose price is not set yet. */
  variants: z.array(ProductVariantInputSchema).min(1).max(100).optional(),
});

export type CreateProductRequest = z.infer<typeof CreateProductRequestSchema>;

/** What a form holds before validation: defaults are not filled in yet. */
export type CreateProductRequestInput = z.input<typeof CreateProductRequestSchema>;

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
  translations: ProductTranslationChangesSchema.optional(),
});

export type UpdateProductRequest = z.infer<typeof UpdateProductRequestSchema>;

/** Publish, hide, archive and restore. */
export const ProductLifecycleRequestSchema = z.object({ version: VersionSchema });

export type ProductLifecycleRequest = z.infer<typeof ProductLifecycleRequestSchema>;

export const DEFAULT_PAGE_SIZE = 24;

/**
 * Query strings carry text, so numbers are coerced. Filters that are left out match everything, with
 * one exception: without a `status` archived products are left out; ask for `archived` to see them.
 */
export const AdminProductListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(DEFAULT_PAGE_SIZE),
  kind: ProductKindSchema.optional(),
  status: ProductStatusSchema.optional().describe("Without it, archived products are left out."),
  availability: AvailabilitySchema.optional(),
  /** Products of the category and of its subcategories. */
  categoryId: z.uuid().optional(),
  collectionId: z.uuid().optional(),
  /** Part of the name in any locale; case and diacritics are ignored. */
  search: text(100).optional(),
});

export type AdminProductListQuery = z.infer<typeof AdminProductListQuerySchema>;

/** The primary image at the smallest generated width, for lists. */
export const ProductThumbnailSchema = z.object({
  /** Immutable: a changed picture gets a new URL. */
  url: z.string(),
  width: z.number().int(),
  height: z.number().int(),
  /** Such as `#a1b2c3`: shown until the picture has loaded. */
  dominantColor: z.string().nullable(),
});

export type ProductThumbnail = z.infer<typeof ProductThumbnailSchema>;

export const AdminProductListItemSchema = AdminProductSchema.pick({
  id: true,
  kind: true,
  status: true,
  availability: true,
  categoryId: true,
  variants: true,
  version: true,
  updatedAt: true,
}).extend({
  names: perLocale(z.string().optional()),
  /** Null without a primary image, and until that image is processed. */
  thumbnail: ProductThumbnailSchema.nullable(),
});

export type AdminProductListItem = z.infer<typeof AdminProductListItemSchema>;

/** Most recently changed first. */
export const AdminProductListResponseSchema = z.object({
  items: z.array(AdminProductListItemSchema),
  page: z.number().int(),
  limit: z.number().int(),
  total: z.number().int(),
});

export type AdminProductListResponse = z.infer<typeof AdminProductListResponseSchema>;
