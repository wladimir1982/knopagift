// The gallery of a product: order, primary image, texts, tags, delete and restore (#73). None of it
// changes the product's version, so an open product form never becomes stale.
import {
  LOCALES,
  type AdminMedia,
  type AdminProductMediaResponse,
  type ReorderMediaRequest,
  type UpdateMediaRequest,
} from "@knopagift/contracts";
import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { reorder, requireFound } from "../catalog/edits";
import { assertNotArchived, lockProduct } from "../catalog/product.repository";
import { assertNoGaps, mustStayPublishable, primaryImageGaps } from "../catalog/publishing";
import { StorefrontCache } from "../catalog/storefront-revalidator";
import { addTags, productTags } from "../catalog/storefront-tags";
import { DATABASE, type Database, type Transaction } from "../db/database.tokens";
import {
  productAddonChoices,
  productAddonGroups,
  productMedia,
  productMediaAddonChoices,
  productMediaTranslations,
  products,
  productVariants,
} from "../db/schema";
import { ProblemException } from "../http/problem";
import { MEDIA_STORAGE, type MediaStorage } from "../media-storage/media-storage";
import { assertBelowLimit, nextPosition } from "./media-uploads.service";
import {
  loadAdminMedia,
  loadOneAdminMedia,
  loadPrimaryImage,
  lockMedia,
  purgeDue,
  restorableIds,
  visibleMedia,
  visiblePositions,
  type MediaRow,
} from "./media.repository";

@Injectable()
export class MediaService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
    private readonly storefront: StorefrontCache,
  ) {}

  async list(productId: string): Promise<AdminProductMediaResponse> {
    requireFound(
      await this.db.query.products.findFirst({ where: { id: productId }, columns: { id: true } }),
    );
    const visible = await this.db
      .select({ id: productMedia.id })
      .from(productMedia)
      .where(visibleMedia(productId))
      .orderBy(productMedia.position, productMedia.id);
    const [items, deleted] = await Promise.all([
      loadAdminMedia(
        this.db,
        this.storage,
        visible.map(({ id }) => id),
      ),
      loadAdminMedia(this.db, this.storage, await restorableIds(this.db, productId)),
    ]);
    return { items, deleted };
  }

  async reorder(productId: string, input: ReorderMediaRequest): Promise<AdminProductMediaResponse> {
    await this.edit(
      async (tx) => {
        const product = await lockProduct(tx, productId);
        assertNotArchived(product);
        return { product };
      },
      async (tx) => {
        for (const { id, position } of reorder(await visiblePositions(tx, productId), input.ids)) {
          await tx.update(productMedia).set({ position }).where(eq(productMedia.id, id));
        }
      },
    );
    return this.list(productId);
  }

  async update(id: string, input: UpdateMediaRequest): Promise<AdminMedia> {
    await this.editItem(id, async (tx, media, productId) => {
      await saveAltTexts(tx, id, input.altTexts);
      if (input.variantId !== undefined) {
        if (input.variantId) await assertVariantOf(tx, productId, input.variantId);
        await tx
          .update(productMedia)
          .set({ variantId: input.variantId })
          .where(eq(productMedia.id, media.id));
      }
      if (input.addonChoiceIds) await replaceChoices(tx, productId, id, input.addonChoiceIds);
    });
    return loadOneAdminMedia(this.db, this.storage, id);
  }

  /** Makes the image the first picture customers see, instead of the current one. */
  async setPrimary(id: string): Promise<AdminProductMediaResponse> {
    const productId = await this.editItem(id, async (tx, media, ofProduct) => {
      // The first picture must be a real one (ADR-0011).
      if (media.type !== "image" || media.provenance === "ai_generated") {
        throw new ProblemException(HttpStatus.UNPROCESSABLE_ENTITY, "media_primary_not_allowed");
      }
      await tx
        .update(productMedia)
        .set({ isPrimary: false })
        .where(and(eq(productMedia.productId, ofProduct), eq(productMedia.isPrimary, true)));
      await tx.update(productMedia).set({ isPrimary: true }).where(eq(productMedia.id, id));
    });
    return this.list(productId);
  }

  /** Hides the item at once; its files stay for 30 days. An unfinished upload is just removed. */
  async remove(id: string): Promise<AdminProductMediaResponse> {
    const productId = await this.editItem(id, async (tx, media) => {
      if (media.status === "pending") {
        await tx.delete(productMedia).where(eq(productMedia.id, id));
      } else {
        await tx
          .update(productMedia)
          .set({ deletedAt: sql`now()`, isPrimary: false })
          .where(eq(productMedia.id, id));
      }
    });
    return this.list(productId);
  }

  /** Puts a deleted item back at the end of the gallery. It is not the primary image any more. */
  async restore(id: string): Promise<AdminProductMediaResponse> {
    const productId = await this.edit(
      async (tx) => lockMedia(tx, id),
      async (tx, { media, product }) => {
        if (!media.deletedAt) return;
        // Not only `purgedAt`: a purge that failed halfway has deleted some of the files.
        const due = await tx.$count(productMedia, and(eq(productMedia.id, id), purgeDue()));
        if (media.purgedAt || due > 0) {
          throw new ProblemException(HttpStatus.CONFLICT, "media_purged");
        }
        const gallery = await visiblePositions(tx, product.id);
        assertBelowLimit(gallery, media.type);
        await tx
          .update(productMedia)
          .set({ deletedAt: null, position: nextPosition(gallery) })
          .where(eq(productMedia.id, id));
      },
    );
    return this.list(productId);
  }

  private editItem(
    id: string,
    change: (tx: Transaction, media: MediaRow, productId: string) => Promise<void>,
  ): Promise<string> {
    return this.edit(
      async (tx) => {
        const locked = await lockMedia(tx, id);
        if (locked.media.deletedAt) requireFound(undefined);
        return locked;
      },
      (tx, { media, product }) => change(tx, media, product.id),
    );
  }

  /**
   * Runs one change under the product's lock and returns the product's id. A published or hidden
   * product must not lose its primary image or one of its alt texts. One that has a gap already
   * (published before the rule existed) can be fixed step by step.
   */
  private async edit<T extends { product: typeof products.$inferSelect }>(
    lock: (tx: Transaction) => Promise<T>,
    change: (tx: Transaction, locked: T) => Promise<void>,
  ): Promise<string> {
    const tags = new Set<string>();
    const productId = await this.db.transaction(async (tx) => {
      const locked = await lock(tx);
      const { id, status } = locked.product;
      const gaps = async () => primaryImageGaps(await loadPrimaryImage(tx, id));
      const complete = mustStayPublishable(status) && (await gaps()).length === 0;
      await change(tx, locked);
      if (complete) assertNoGaps(await gaps());
      addTags(tags, await productTags(tx, id));
      return id;
    });
    this.storefront.changed(tags);
    return productId;
  }
}

async function saveAltTexts(
  tx: Transaction,
  mediaId: string,
  altTexts: UpdateMediaRequest["altTexts"],
): Promise<void> {
  const table = productMediaTranslations;
  for (const locale of LOCALES) {
    const alt = altTexts?.[locale];
    if (alt === undefined) continue;
    if (alt === null) {
      await tx.delete(table).where(and(eq(table.mediaId, mediaId), eq(table.locale, locale)));
    } else {
      await tx
        .insert(table)
        .values({ mediaId, locale, alt })
        .onConflictDoUpdate({ target: [table.mediaId, table.locale], set: { alt } });
    }
  }
}

async function assertVariantOf(
  tx: Transaction,
  productId: string,
  variantId: string,
): Promise<void> {
  const count = await tx.$count(
    productVariants,
    and(
      eq(productVariants.id, variantId),
      eq(productVariants.productId, productId),
      isNull(productVariants.archivedAt),
    ),
  );
  if (count === 0) throw tagInvalid(["variantId"]);
}

async function replaceChoices(
  tx: Transaction,
  productId: string,
  mediaId: string,
  choiceIds: readonly string[],
): Promise<void> {
  const ids = [...new Set(choiceIds)];
  const rows =
    ids.length === 0
      ? []
      : await tx
          .select({ id: productAddonChoices.id })
          .from(productAddonChoices)
          .innerJoin(productAddonGroups, eq(productAddonGroups.id, productAddonChoices.groupId))
          .where(
            and(inArray(productAddonChoices.id, ids), eq(productAddonGroups.productId, productId)),
          );
  const allowed = new Set(rows.map(({ id }) => id));
  const refused = choiceIds.flatMap((id, index) =>
    allowed.has(id) ? [] : [`addonChoiceIds.${index}`],
  );
  if (refused.length > 0) throw tagInvalid(refused);

  await tx.delete(productMediaAddonChoices).where(eq(productMediaAddonChoices.mediaId, mediaId));
  if (ids.length > 0) {
    await tx
      .insert(productMediaAddonChoices)
      .values(ids.map((choiceId) => ({ mediaId, choiceId })));
  }
}

function tagInvalid(fields: string[]): ProblemException {
  return new ProblemException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    "media_tag_invalid",
    undefined,
    fields,
  );
}
