// Reading and locking media, and turning rows into the contract's shapes. The URLs of generated
// files are built in one place, `toFiles`, for the admin and the storefront.
import type {
  AdminMedia,
  Locale,
  MediaFile,
  MediaType,
  ProductThumbnail,
  PublicMedia,
} from "@knopagift/contracts";
import { and, desc, eq, inArray, isNotNull, isNull, ne, not, or, sql, type SQL } from "drizzle-orm";
import { requireFound } from "../catalog/edits";
import { assertNotArchived, lockProduct } from "../catalog/product.repository";
import type { Database, Transaction } from "../db/database.tokens";
import {
  productMedia,
  productMediaFiles,
  type productMediaSources,
  type products,
} from "../db/schema";
import type { MediaStorage } from "../media-storage/media-storage";

export type MediaRow = typeof productMedia.$inferSelect;
export type SourceRow = typeof productMediaSources.$inferSelect;
type FileRow = typeof productMediaFiles.$inferSelect;
type ProductRow = typeof products.$inferSelect;

/**
 * An upload that was not finalized by now never will be: its URL expired long ago (15 minutes). It
 * is not listed and does not count towards the limits; the purge job deletes its row.
 */
export const UPLOAD_ABANDONED_AFTER_MINUTES = 60;

export const PURGE_AFTER_DAYS = 30;

/**
 * Deleted so long ago that the purge job may have deleted some of its files already: it can no longer
 * be restored, purged or not. Like visibleMedia() it reads the clock, not now(): a transaction that
 * waited for a lock must not decide by the time it started.
 */
export function purgeDue(): SQL {
  return sql`${productMedia.deletedAt} < clock_timestamp() - make_interval(days => ${PURGE_AFTER_DAYS})`;
}

/** Items of the gallery: not deleted, and not an abandoned upload. */
export function visibleMedia(productId: string) {
  return and(
    eq(productMedia.productId, productId),
    isNull(productMedia.deletedAt),
    or(
      ne(productMedia.status, "pending"),
      sql`${productMedia.createdAt} > clock_timestamp() - make_interval(mins => ${UPLOAD_ABANDONED_AFTER_MINUTES})`,
    ),
  );
}

/** The gallery in display order. */
export async function visiblePositions(
  tx: Transaction,
  productId: string,
): Promise<{ id: string; type: MediaType; position: number }[]> {
  return tx
    .select({ id: productMedia.id, type: productMedia.type, position: productMedia.position })
    .from(productMedia)
    .where(visibleMedia(productId))
    .orderBy(productMedia.position, productMedia.id);
}

/**
 * Locks a media item and its product, in this order like every change of a product, so the limits,
 * the primary image and publishing see a state nobody else is changing. The product must not be
 * archived.
 */
export async function lockMedia(
  tx: Transaction,
  id: string,
): Promise<{ media: MediaRow; product: ProductRow }> {
  const [found] = await tx
    .select({ productId: productMedia.productId })
    .from(productMedia)
    .where(eq(productMedia.id, id));
  const productId = requireFound(found?.productId ?? undefined);
  const product = await lockProduct(tx, productId);
  assertNotArchived(product);
  const [media] = await tx.select().from(productMedia).where(eq(productMedia.id, id)).for("update");
  return { media: requireFound(media), product };
}

const MEDIA_WITH = {
  translations: true,
  addonChoices: { orderBy: { choiceId: "asc" } },
  sources: { orderBy: { position: "asc" } },
  files: true,
  variant: { columns: { archivedAt: true } },
} as const;

async function findMedia(db: Database | Transaction, ids: readonly string[]) {
  if (ids.length === 0) return [];
  const rows = await db.query.productMedia.findMany({
    where: { id: { in: [...ids] } },
    with: MEDIA_WITH,
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

type LoadedMedia = Awaited<ReturnType<typeof findMedia>>[number];

/** The media items with these ids, in the same order. */
export async function loadAdminMedia(
  db: Database | Transaction,
  storage: MediaStorage,
  ids: readonly string[],
): Promise<AdminMedia[]> {
  const rows = await findMedia(db, ids);
  return rows.flatMap((row) => {
    // Deleted together with its product: there is nothing to show it on.
    if (row.productId === null) return [];
    return {
      ...sharedFields(storage, row),
      productId: row.productId,
      status: row.status,
      failureReason: row.failureReason,
      altTexts: altTextsOf(row.translations),
      hasOriginal: row.sources.some(({ role, key }) => role === "original" && key !== null),
      deletedAt: row.deletedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  });
}

export async function loadOneAdminMedia(
  db: Database | Transaction,
  storage: MediaStorage,
  id: string,
): Promise<AdminMedia> {
  const [media] = await loadAdminMedia(db, storage, [id]);
  return requireFound(media);
}

/** Deleted items that can still be restored, the last deleted first. */
export async function restorableIds(db: Database, productId: string): Promise<string[]> {
  const rows = await db
    .select({ id: productMedia.id })
    .from(productMedia)
    .where(
      and(
        eq(productMedia.productId, productId),
        isNotNull(productMedia.deletedAt),
        isNull(productMedia.purgedAt),
        not(purgeDue()),
      ),
    )
    .orderBy(desc(productMedia.deletedAt), desc(productMedia.id));
  return rows.map(({ id }) => id);
}

/** What the storefront shows of a product, in display order. For the product page (#85). */
export async function loadPublicMedia(
  db: Database | Transaction,
  storage: MediaStorage,
  productId: string,
  locale: Locale,
): Promise<PublicMedia[]> {
  const ids = await db
    .select({ id: productMedia.id })
    .from(productMedia)
    .where(and(visibleMedia(productId), eq(productMedia.status, "ready")))
    .orderBy(productMedia.position, productMedia.id);
  const rows = await findMedia(
    db,
    ids.map(({ id }) => id),
  );
  return rows.flatMap((row) => {
    const { width, height } = row;
    // A database constraint: ready media has its dimensions.
    if (width === null || height === null) return [];
    const alt = row.translations.find((translation) => translation.locale === locale)?.alt ?? null;
    return { ...sharedFields(storage, row), width, height, alt };
  });
}

/** What publishing looks at (src/catalog/publishing.ts); undefined without a primary image. */
export async function loadPrimaryImage(tx: Transaction, productId: string) {
  const row = await tx.query.productMedia.findFirst({
    where: { productId, isPrimary: true },
    with: { translations: true },
  });
  return row && { status: row.status, altTexts: altTextsOf(row.translations) };
}

/**
 * The ready primary images of these products by product id, each at its smallest generated width.
 * WebP: every browser of the admin shows it, and at this size AVIF would save next to nothing.
 */
export async function loadThumbnails(
  db: Database,
  storage: MediaStorage,
  productIds: readonly string[],
): Promise<Map<string, ProductThumbnail>> {
  if (productIds.length === 0) return new Map();
  const rows = await db
    .selectDistinctOn([productMedia.productId], {
      productId: productMedia.productId,
      dominantColor: productMedia.dominantColor,
      key: productMediaFiles.key,
      width: productMediaFiles.width,
      height: productMediaFiles.height,
    })
    .from(productMedia)
    .innerJoin(productMediaFiles, eq(productMediaFiles.mediaId, productMedia.id))
    .where(
      and(
        inArray(productMedia.productId, [...productIds]),
        eq(productMedia.isPrimary, true),
        // The rows of the files are written before the files exist (media-image.ts).
        eq(productMedia.status, "ready"),
        eq(productMediaFiles.kind, "image"),
        eq(productMediaFiles.format, "webp"),
      ),
    )
    .orderBy(productMedia.productId, productMediaFiles.width);
  return new Map(
    rows.flatMap(({ productId, key, ...image }) =>
      productId === null ? [] : [[productId, { ...image, url: storage.publicUrl(key) }]],
    ),
  );
}

function sharedFields(storage: MediaStorage, row: LoadedMedia) {
  const frames = row.sources.filter(({ role }) => role === "frame");
  // The rows are written before the files exist (media-image.ts).
  const files = row.status === "ready" ? row.files : [];
  return {
    id: row.id,
    type: row.type,
    provenance: row.provenance,
    primary: row.isPrimary,
    width: row.width,
    height: row.height,
    dominantColor: row.dominantColor,
    thumbHash: row.thumbHash,
    durationMs: row.durationMs,
    // An archived variant is not shown anywhere, and could not be sent back in an update.
    variantId: row.variant?.archivedAt ? null : row.variantId,
    addonChoiceIds: row.addonChoices.map(({ choiceId }) => choiceId),
    files: toFiles(
      storage,
      files.filter(({ frameId }) => frameId === null),
    ),
    frames: frames.map(({ id }) => ({
      files: toFiles(
        storage,
        files.filter(({ frameId }) => frameId === id),
      ),
    })),
  };
}

/** Generated files with their public URLs, made from the stored keys. */
function toFiles(storage: MediaStorage, rows: readonly FileRow[]): MediaFile[] {
  return rows
    .map(({ key, kind, format, width, height }) => ({
      url: storage.publicUrl(key),
      kind,
      format,
      width,
      height,
    }))
    .sort(
      (a, b) =>
        a.kind.localeCompare(b.kind) || a.format.localeCompare(b.format) || a.width - b.width,
    );
}

function altTextsOf(rows: readonly { locale: Locale; alt: string }[]) {
  return Object.fromEntries(rows.map(({ locale, alt }) => [locale, alt])) as Partial<
    Record<Locale, string>
  >;
}
