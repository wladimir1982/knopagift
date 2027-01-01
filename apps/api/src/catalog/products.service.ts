import {
  tracksStock,
  type AdminProduct,
  type AdminProductListQuery,
  type AdminProductListResponse,
  type CreateProductRequest,
  type ProductStatus,
  type UpdateProductRequest,
} from "@knopagift/contracts";
import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import { and, desc, eq, exists, inArray, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { assertRecentStepUp, type AdminSession } from "../admin-auth/admin-session";
import { DATABASE, type Database, type Transaction } from "../db/database.tokens";
import { categories, productCollections, productTranslations, products } from "../db/schema";
import { SqlState, onSqlState } from "../db/sql-state";
import { ProblemException } from "../http/problem";
import { detachMedia } from "../media/detach-media";
import { loadPrimaryImage, loadThumbnails } from "../media/media.repository";
import { MEDIA_STORAGE, type MediaStorage } from "../media-storage/media-storage";
import { assertAccessoryRules } from "./accessories";
import { requireVersion } from "./edits";
import { assertOneOfAKind } from "./one-of-a-kind";
import { saveProductTranslations } from "./page-translations";
import {
  hasTranslation,
  insertVariant,
  loadProduct,
  loadProductListItems,
  lockOfferedAccessories,
  lockProduct,
  lockProductForEdit,
  variantInUse,
} from "./product.repository";
import {
  assertPublishable,
  assertReadyForStorefront,
  isReadyForStorefront,
  mustStayPublishable,
  type PublishableImage,
} from "./publishing";
import { startTrackingStock, stopTrackingStock } from "./stock.repository";
import { StorefrontCache } from "./storefront-revalidator";
import { addTags, productTags } from "./storefront-tags";

export type LifecycleAction = "publish" | "hide" | "archive" | "restore";

/** The statuses each action starts from (docs/plan.md, section 4). */
const ALLOWED_FROM: Record<LifecycleAction, readonly ProductStatus[]> = {
  publish: ["draft", "hidden"],
  hide: ["published"],
  archive: ["draft", "published", "hidden"],
  restore: ["archived"],
};

@Injectable()
export class ProductsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly storefront: StorefrontCache,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
  ) {}

  async list(query: AdminProductListQuery): Promise<AdminProductListResponse> {
    const { page, limit } = query;
    const where = this.listFilter(query);
    const [total, rows] = await Promise.all([
      this.db.$count(products, where),
      this.db
        .select({ id: products.id })
        .from(products)
        .where(where)
        .orderBy(desc(products.updatedAt), desc(products.id))
        .limit(limit)
        .offset((page - 1) * limit),
    ]);
    const ids = rows.map((row) => row.id);
    const [items, thumbnails] = await Promise.all([
      loadProductListItems(this.db, ids),
      loadThumbnails(this.db, this.storage, ids),
    ]);
    return {
      items: items.map((item) => ({ ...item, thumbnail: thumbnails.get(item.id) ?? null })),
      page,
      limit,
      total,
    };
  }

  async get(id: string): Promise<AdminProduct> {
    return loadProduct(this.db, id);
  }

  /** A new product is always a draft, so the storefront is not affected. */
  async create(input: CreateProductRequest): Promise<AdminProduct> {
    assertAccessoryRules(input, input.collectionIds);
    return this.db.transaction(async (tx) => {
      const { availability } = input;
      const [row] = await onSqlState(
        tx
          .insert(products)
          .values({
            kind: input.kind,
            availability,
            leadTimeDays: availability === "made_to_order" ? input.leadTimeDays : null,
            categoryId: input.categoryId,
          })
          .returning({ id: products.id }),
        SqlState.foreignKeyViolation,
        categoryNotFound,
      );
      if (!row) throw new Error("No product was created");
      const productId = row.id;

      await saveProductTranslations(tx, productId, input.translations);
      await replaceCollections(tx, productId, input.collectionIds ?? []);
      // Every product has at least one variant; the default one has no label and no price yet.
      for (const [position, variant] of (input.variants ?? [{}]).entries()) {
        await insertVariant(tx, {
          productId,
          position,
          tracksStock: tracksStock(availability),
          input: variant,
          skuPath: `variants.${position}.sku`,
        });
      }
      const created = await loadProduct(tx, productId);
      assertOneOfAKind(created);
      return created;
    });
  }

  async update(
    session: AdminSession,
    id: string,
    input: UpdateProductRequest,
  ): Promise<AdminProduct> {
    const tags = new Set<string>();
    const product = await this.db.transaction(async (tx) => {
      const current = await lockProductForEdit(tx, id, input.version);
      addTags(tags, await productTags(tx, id));

      const availability = input.availability ?? current.availability;
      assertAccessoryRules({ kind: current.kind, availability }, input.collectionIds);
      const leadTimeDays =
        input.leadTimeDays === undefined ? current.leadTimeDays : input.leadTimeDays;
      const fields = {
        availability,
        leadTimeDays: availability === "made_to_order" ? leadTimeDays : null,
        categoryId: input.categoryId === undefined ? current.categoryId : input.categoryId,
      };

      if (tracksStock(current.availability) && !tracksStock(availability)) {
        await stopTrackingStock(tx, id, { createdBy: session.adminId });
      } else if (!tracksStock(current.availability) && tracksStock(availability)) {
        await startTrackingStock(tx, id);
      }
      if (input.collectionIds) await replaceCollections(tx, id, input.collectionIds);
      if (input.translations) {
        await saveProductTranslations(tx, id, input.translations);
        if (!(await hasTranslation(tx, id))) {
          throw new ProblemException(HttpStatus.BAD_REQUEST, "validation_failed", undefined, [
            "translations",
          ]);
        }
      }
      // Before the product's own row: a missing category should be a listed gap, not the failure of
      // the database constraint behind it.
      const changed = { ...(await loadProduct(tx, id)), ...fields };
      assertOneOfAKind(changed);
      if (mustStayPublishable(current.status)) assertPublishable(changed);
      await onSqlState(
        tx
          .update(products)
          .set({ ...fields, version: current.version + 1 })
          .where(eq(products.id, id)),
        SqlState.foreignKeyViolation,
        categoryNotFound,
      );

      addTags(tags, await productTags(tx, id));
      return loadProduct(tx, id);
    });
    this.storefront.changed(tags);
    return product;
  }

  async changeStatus(id: string, action: LifecycleAction, version: number): Promise<AdminProduct> {
    const tags = new Set<string>();
    const product = await this.db.transaction(async (tx) => {
      const current = requireVersion(await lockProduct(tx, id), version);
      if (!ALLOWED_FROM[action].includes(current.status)) {
        throw new ProblemException(HttpStatus.CONFLICT, "product_status_conflict");
      }
      addTags(tags, await productTags(tx, id));

      if (action === "publish") await lockOfferedAccessories(tx, id);
      const status = statusAfter(action, await loadProduct(tx, id), await loadPrimaryImage(tx, id));
      await tx
        .update(products)
        .set({
          status,
          archivedAt: status === "archived" ? sql`now()` : null,
          version: current.version + 1,
        })
        .where(eq(products.id, id));

      addTags(tags, await productTags(tx, id));
      return loadProduct(tx, id);
    });
    this.storefront.changed(tags);
    return product;
  }

  /**
   * Deletes a draft with everything it owns. Irreversible, so it needs a recent passkey
   * confirmation (ADR-0006). A draft with stock movements stays: the log is append-only. So does an
   * accessory that a product offers: remove the choice first (#70). Its media stays until the purge job
   * has deleted the files.
   */
  async remove(session: AdminSession, id: string): Promise<void> {
    assertRecentStepUp(session, new Date());
    await this.db.transaction(async (tx) => {
      const current = await lockProduct(tx, id);
      if (current.status !== "draft") {
        throw new ProblemException(HttpStatus.CONFLICT, "product_status_conflict");
      }
      await detachMedia(tx, id);
      await onSqlState(
        tx.delete(products).where(eq(products.id, id)),
        SqlState.restrictViolation,
        variantInUse,
      );
    });
  }

  private listFilter(query: AdminProductListQuery): SQL | undefined {
    const { kind, status, availability, categoryId, collectionId, search } = query;
    return and(
      kind && eq(products.kind, kind),
      // Archived products are out of the way until they are asked for.
      status ? eq(products.status, status) : ne(products.status, "archived"),
      availability && eq(products.availability, availability),
      categoryId
        ? or(
            eq(products.categoryId, categoryId),
            inArray(
              products.categoryId,
              this.db
                .select({ id: categories.id })
                .from(categories)
                .where(eq(categories.parentId, categoryId)),
            ),
          )
        : undefined,
      collectionId
        ? exists(
            this.db
              .select({ one: sql`1` })
              .from(productCollections)
              .where(
                and(
                  eq(productCollections.productId, products.id),
                  eq(productCollections.collectionId, collectionId),
                ),
              ),
          )
        : undefined,
      // strpos, not LIKE: `%` and `_` in the search are ordinary characters.
      search
        ? exists(
            this.db
              .select({ one: sql`1` })
              .from(productTranslations)
              .where(
                and(
                  eq(productTranslations.productId, products.id),
                  sql`strpos(unaccent(lower(${productTranslations.name})), unaccent(lower(${search}))) > 0`,
                ),
              ),
          )
        : undefined,
    );
  }
}

/** The status an action leads to; refuses to publish a product that is not ready. */
function statusAfter(
  action: LifecycleAction,
  product: AdminProduct,
  image: PublishableImage | undefined,
): ProductStatus {
  switch (action) {
    case "publish":
      assertReadyForStorefront(product, image);
      return "published";
    case "hide":
      return "hidden";
    case "archive":
      return "archived";
    case "restore":
      // Never straight back to the storefront; a product that is not ready is a draft again.
      return isReadyForStorefront(product, image) ? "hidden" : "draft";
  }
}

function categoryNotFound(): ProblemException {
  return new ProblemException(HttpStatus.UNPROCESSABLE_ENTITY, "category_not_found", undefined, [
    "categoryId",
  ]);
}

async function replaceCollections(
  tx: Transaction,
  productId: string,
  collectionIds: string[],
): Promise<void> {
  const ids = [...new Set(collectionIds)];
  await tx
    .delete(productCollections)
    .where(
      and(
        eq(productCollections.productId, productId),
        ids.length > 0 ? notInArray(productCollections.collectionId, ids) : undefined,
      ),
    );
  if (ids.length === 0) return;
  await onSqlState(
    tx
      .insert(productCollections)
      .values(ids.map((collectionId) => ({ productId, collectionId })))
      .onConflictDoNothing(),
    SqlState.foreignKeyViolation,
    () =>
      new ProblemException(HttpStatus.UNPROCESSABLE_ENTITY, "collection_not_found", undefined, [
        "collectionIds",
      ]),
  );
}
