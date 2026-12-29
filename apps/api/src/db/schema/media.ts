// Product media (ADR-0011, ADR-0017; #73): photos, videos and 360° sets of products and accessories.
//
//   product_media                 one item of the gallery; a 360° set is one item
//   product_media_translations    alt texts
//   product_media_addon_choices   the add-on choices a picture shows
//   product_media_sources         files in the private bucket: what was uploaded
//   product_media_files           generated files in the public bucket (#74, #75)
//
// Storage keys are kept here, so files are deleted without listing a bucket. For the same reason a
// media row outlives its product: deleting a draft marks its media as deleted and leaves the rows to
// the purge job (src/media/media-purge.ts), which deletes the public files 30 days later.
//
// Rules in the service layer: tags point to a variant and add-on choices of the same product; the
// limits per product; only an `edited` image has an original.
import {
  MEDIA_FILE_FORMATS,
  MEDIA_FILE_KINDS,
  MEDIA_PROVENANCES,
  MEDIA_STATUSES,
  MEDIA_TYPES,
  type MediaFailureReason,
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
} from "drizzle-orm/pg-core";
import { id, timestamps, timestamptz } from "../columns";
import { productAddonChoices, products, productVariants } from "./catalog";
import { localeEnum } from "./common";

/** `master`: what the public files are made from; `frame`: one of a 360° set; `original`: unedited. */
export const MEDIA_SOURCE_ROLES = ["master", "frame", "original"] as const;

export const mediaTypeEnum = pgEnum("media_type", MEDIA_TYPES);
export const mediaStatusEnum = pgEnum("media_status", MEDIA_STATUSES);
export const mediaProvenanceEnum = pgEnum("media_provenance", MEDIA_PROVENANCES);
export const mediaSourceRoleEnum = pgEnum("media_source_role", MEDIA_SOURCE_ROLES);
export const mediaFileKindEnum = pgEnum("media_file_kind", MEDIA_FILE_KINDS);
export const mediaFileFormatEnum = pgEnum("media_file_format", MEDIA_FILE_FORMATS);

export const productMedia = snakeCase.table(
  "product_media",
  {
    id: id(),
    /** NULL once the product is deleted; the row then waits for the purge job. */
    productId: uuid().references(() => products.id, { onDelete: "set null" }),
    type: mediaTypeEnum().notNull(),
    status: mediaStatusEnum().notNull().default("pending"),
    /** Set exactly when the status is `failed`. Text: a new reason needs no migration. */
    failureReason: text().$type<MediaFailureReason>(),
    provenance: mediaProvenanceEnum().notNull(),
    /** Display order among the product's media. */
    position: integer().notNull().default(0),
    /** The picture shown in lists and first on the page; one per product. */
    isPrimary: boolean().notNull().default(false),
    /** The variant the picture shows. */
    variantId: uuid().references(() => productVariants.id, { onDelete: "set null" }),
    /** Set by the worker, with everything below: part of the public keys. */
    contentHash: text(),
    width: integer(),
    height: integer(),
    /** `#rrggbb`. */
    dominantColor: text(),
    /** Base64. */
    thumbHash: text(),
    /** Videos only. A video's poster is in `product_media_files`. */
    durationMs: integer(),
    /** Hidden at once; can be restored until it is purged. */
    deletedAt: timestamptz(),
    /** When the public files were deleted. */
    purgedAt: timestamptz(),
    ...timestamps(),
  },
  (table) => [
    index().on(table.productId),
    index().on(table.variantId),
    uniqueIndex("product_media_primary_unique")
      .on(table.productId)
      .where(sql`${table.isPrimary}`),
    check(
      "product_media_primary_real_image",
      sql`NOT ${table.isPrimary} OR (${table.type} = 'image' AND ${table.provenance} <> 'ai_generated' AND ${table.deletedAt} IS NULL)`,
    ),
    check(
      "product_media_product_unless_deleted",
      sql`${table.productId} IS NOT NULL OR ${table.deletedAt} IS NOT NULL`,
    ),
    check(
      "product_media_purged_after_deleted",
      sql`${table.purgedAt} IS NULL OR ${table.deletedAt} IS NOT NULL`,
    ),
    check(
      "product_media_failure_reason",
      sql`(${table.status} = 'failed') = (${table.failureReason} IS NOT NULL)`,
    ),
    check(
      "product_media_ready_has_dimensions",
      sql`${table.status} <> 'ready' OR (${table.width} IS NOT NULL AND ${table.height} IS NOT NULL)`,
    ),
    check("product_media_position_not_negative", sql`${table.position} >= 0`),
    check("product_media_width_positive", sql`${table.width} > 0`),
    check("product_media_height_positive", sql`${table.height} > 0`),
    check(
      "product_media_duration_of_video",
      sql`${table.durationMs} IS NULL OR (${table.type} = 'video' AND ${table.durationMs} > 0)`,
    ),
  ],
);

/** The alt text in one locale. */
export const productMediaTranslations = snakeCase.table(
  "product_media_translations",
  {
    mediaId: uuid()
      .notNull()
      .references(() => productMedia.id, { onDelete: "cascade" }),
    locale: localeEnum().notNull(),
    alt: text().notNull(),
    ...timestamps(),
  },
  (table) => [
    primaryKey({ columns: [table.mediaId, table.locale] }),
    check("product_media_translations_alt_not_empty", sql`${table.alt} <> ''`),
  ],
);

/** A picture tagged with an add-on choice, such as "with the grey bed". */
export const productMediaAddonChoices = snakeCase.table(
  "product_media_addon_choices",
  {
    mediaId: uuid()
      .notNull()
      .references(() => productMedia.id, { onDelete: "cascade" }),
    choiceId: uuid().notNull(),
    ...timestamps(),
  },
  (table) => [
    primaryKey({ columns: [table.mediaId, table.choiceId] }),
    // Named here: the generated name is longer than PostgreSQL allows, so Drizzle would hash it.
    foreignKey({
      name: "product_media_addon_choices_choice_id_fkey",
      columns: [table.choiceId],
      foreignColumns: [productAddonChoices.id],
    }).onDelete("cascade"),
    index().on(table.choiceId),
  ],
);

/**
 * One uploaded file. The browser uploads it to `incoming/<id>`, which a lifecycle rule empties after
 * a day; finalize copies it to a key of its own that no upload URL can write to.
 */
export const productMediaSources = snakeCase.table(
  "product_media_sources",
  {
    id: id(),
    mediaId: uuid()
      .notNull()
      .references(() => productMedia.id, { onDelete: "cascade" }),
    role: mediaSourceRoleEnum().notNull(),
    /** The order of the frames; 0 for the other roles, so an item has one master and one original. */
    position: integer().notNull().default(0),
    /** Declared by the uploader; after finalize, what the content really is. */
    contentType: text().notNull(),
    /** Bytes; int4 is enough for 200 MB. */
    size: integer().notNull(),
    /** In `media-private`; NULL until finalized. */
    key: text().unique(),
    ...timestamps(),
  },
  (table) => [
    unique().on(table.mediaId, table.role, table.position),
    check("product_media_sources_position_not_negative", sql`${table.position} >= 0`),
    check("product_media_sources_size_positive", sql`${table.size} > 0`),
  ],
);

/** One generated file in the public bucket `media`. */
export const productMediaFiles = snakeCase.table(
  "product_media_files",
  {
    /** Contains the content hash, so a file never changes: `p/<mediaId>/<hash>-960.avif`. */
    key: text().primaryKey(),
    mediaId: uuid()
      .notNull()
      .references(() => productMedia.id, { onDelete: "cascade" }),
    /** The frame of a 360° set it was made from; NULL for other media. */
    frameId: uuid().references(() => productMediaSources.id, { onDelete: "cascade" }),
    kind: mediaFileKindEnum().notNull(),
    format: mediaFileFormatEnum().notNull(),
    width: integer().notNull(),
    height: integer().notNull(),
    ...timestamps(),
  },
  (table) => [
    index().on(table.mediaId),
    index().on(table.frameId),
    check("product_media_files_width_positive", sql`${table.width} > 0`),
    check("product_media_files_height_positive", sql`${table.height} > 0`),
  ],
);
