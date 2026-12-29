import {
  tracksStock,
  type AdminProduct,
  type CreateProductVariantRequest,
  type ReorderProductVariantsRequest,
  type StockAdjustmentRequest,
  type StockAdjustmentResponse,
  type UpdateProductVariantRequest,
} from "@knopagift/contracts";
import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import { and, eq, isNull, sql } from "drizzle-orm";
import { assertRecentStepUp, type AdminSession } from "../admin-auth/admin-session";
import { DATABASE, type Database, type Transaction } from "../db/database.tokens";
import { productVariants, products, stockMovements } from "../db/schema";
import { SqlState, onSqlState } from "../db/sql-state";
import { ProblemException } from "../http/problem";
import { reorder, requireFound } from "./edits";
import { assertOneOfAKind, assertOneOfAKindAdjustment } from "./one-of-a-kind";
import {
  assertNotArchived,
  insertVariant,
  loadProduct,
  lockProduct,
  lockProductForEdit,
  updateVariant,
  variantInUse,
} from "./product.repository";
import { assertPublishable, mustStayPublishable } from "./publishing";
import { adjustStock, writeOffStock } from "./stock.repository";
import { StorefrontCache } from "./storefront-revalidator";
import { addTags, productTags } from "./storefront-tags";

type LockedProduct = Awaited<ReturnType<typeof lockProductForEdit>>;
type LiveVariant = Awaited<ReturnType<typeof lockLiveVariants>>[number];

@Injectable()
export class ProductVariantsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly storefront: StorefrontCache,
  ) {}

  /** Adds a variant after the others. */
  async add(productId: string, input: CreateProductVariantRequest): Promise<AdminProduct> {
    return this.edit(productId, input.version, async (tx, product, variants) => {
      await insertVariant(tx, {
        productId,
        position: Math.max(-1, ...variants.map((variant) => variant.position)) + 1,
        tracksStock: tracksStock(product.availability),
        input,
        skuPath: "sku",
      });
      assertOneOfAKind(await loadProduct(tx, productId));
    });
  }

  async update(
    productId: string,
    variantId: string,
    input: UpdateProductVariantRequest,
  ): Promise<AdminProduct> {
    return this.edit(productId, input.version, async (tx, _product, variants) => {
      requireFound(variants.find((variant) => variant.id === variantId));
      await updateVariant(tx, variantId, input);
    });
  }

  async reorder(productId: string, input: ReorderProductVariantsRequest): Promise<AdminProduct> {
    return this.edit(productId, input.version, async (tx, _product, variants) => {
      for (const { id, position } of reorder(variants, input.ids)) {
        await tx.update(productVariants).set({ position }).where(eq(productVariants.id, id));
      }
    });
  }

  /**
   * Deletes a variant without stock movements and archives one that has them, after writing off its
   * units left (#59). A variant offered as an add-on choice is archived too, which hides the choice,
   * but never deleted: remove the choice first (#70). Deleting is irreversible, so it needs a recent passkey confirmation (ADR-0006).
   */
  async remove(
    session: AdminSession,
    productId: string,
    variantId: string,
    version: number,
  ): Promise<AdminProduct> {
    assertRecentStepUp(session, new Date());
    return this.edit(productId, version, async (tx, _product, variants) => {
      const variant = requireFound(variants.find((row) => row.id === variantId));
      if (variants.length === 1) {
        throw new ProblemException(HttpStatus.CONFLICT, "last_variant");
      }
      // The variant is locked, so no movement can appear between this check and the delete.
      const ofVariant = eq(productVariants.id, variantId);
      if ((await tx.$count(stockMovements, eq(stockMovements.variantId, variantId))) > 0) {
        await writeOffStock(tx, variant, "variant_archived", { createdBy: session.adminId });
        await tx
          .update(productVariants)
          .set({ archivedAt: sql`now()` })
          .where(ofVariant);
      } else {
        await onSqlState(
          tx.delete(productVariants).where(ofVariant),
          SqlState.restrictViolation,
          variantInUse,
        );
      }
    });
  }

  /** A manual stock correction, logged with the admin who made it. Never changes the version. */
  async adjustStock(
    session: AdminSession,
    productId: string,
    variantId: string,
    input: StockAdjustmentRequest,
  ): Promise<StockAdjustmentResponse> {
    const tags = new Set<string>();
    const stock = await this.db.transaction(async (tx) => {
      const product = await lockProduct(tx, productId);
      const variants = await lockLiveVariants(tx, productId);
      const variant = requireFound(variants.find((row) => row.id === variantId));
      assertNotArchived(product);
      if (variant.stock === null) {
        throw new ProblemException(HttpStatus.CONFLICT, "stock_not_tracked");
      }
      assertOneOfAKindAdjustment(product, { id: variantId, stock: variant.stock }, input.delta);
      const result = await adjustStock(tx, {
        variantId,
        delta: input.delta,
        note: input.note,
        createdBy: session.adminId,
      });
      if (!result.ok) throw new ProblemException(HttpStatus.CONFLICT, result.error);
      addTags(tags, await productTags(tx, productId));
      return result.stock;
    });
    this.storefront.changed(tags);
    return { variantId, stock };
  }

  /** Runs one change of a product's variants under its version, rules and cache tags. */
  private async edit(
    productId: string,
    version: number,
    change: (tx: Transaction, product: LockedProduct, variants: LiveVariant[]) => Promise<void>,
  ): Promise<AdminProduct> {
    const tags = new Set<string>();
    const result = await this.db.transaction(async (tx) => {
      const product = await lockProductForEdit(tx, productId, version);
      await change(tx, product, await lockLiveVariants(tx, productId));
      await tx
        .update(products)
        .set({ version: product.version + 1 })
        .where(eq(products.id, productId));
      const changed = await loadProduct(tx, productId);
      if (mustStayPublishable(product.status)) assertPublishable(changed);
      addTags(tags, await productTags(tx, productId));
      return changed;
    });
    this.storefront.changed(tags);
    return result;
  }
}

/** In id order, like every lock on several variants, so concurrent changes never deadlock. */
function lockLiveVariants(tx: Transaction, productId: string) {
  return tx
    .select({
      id: productVariants.id,
      position: productVariants.position,
      stock: productVariants.stock,
    })
    .from(productVariants)
    .where(and(eq(productVariants.productId, productId), isNull(productVariants.archivedAt)))
    .orderBy(productVariants.id)
    .for("update");
}
