// Stock changes (ADR-0005): the only code that writes `product_variants.stock`. Each change is one
// conditional UPDATE, so concurrent orders and fair sales can never take stock below zero, and the
// movement is written in the same transaction, so the log always adds up to the stock.
import type { StockMovementReason } from "@knopagift/contracts";
import { and, eq, gte, isNull, sql, type SQL } from "drizzle-orm";
import type { Database, Transaction } from "../db/database.tokens";
import { productVariants, stockMovements } from "../db/schema";

/** Where a stock change runs: the API's database, or a transaction it takes part in (an order). */
export type StockExecutor = Database | Transaction;

/** The largest value of a PostgreSQL `integer`, the type of stock and deltas. */
const MAX_INTEGER = 2_147_483_647;

/** The order, fair or person behind a movement. */
export interface MovementDetails {
  /** The order, fair or other record behind the change. */
  referenceId?: string;
  /** Only text a person wrote; what the system does is told by the reason. */
  note?: string;
  /** The admin who made the change; omitted for system changes such as online orders. */
  createdBy?: string;
}

export interface DecrementStockInput extends MovementDetails {
  variantId: string;
  /** Units leaving stock: a positive integer. */
  quantity: number;
  reason: Extract<StockMovementReason, "order" | "fair_taken" | "fair_sold">;
}

export interface AdjustStockInput extends MovementDetails {
  variantId: string;
  /** Signed correction: positive adds units, negative removes them; never zero. */
  delta: number;
}

export type StockChangeResult =
  | { ok: true; stock: number; movementId: string }
  /**
   * Nothing changed: the variant has fewer units than the change removes, does not track stock
   * (NULL stock), does not exist, or is archived and units should leave it.
   */
  | { ok: false; error: "not_enough_stock" };

/**
 * Takes `quantity` units of a variant out of stock (an order, a fair) and logs the movement.
 * `UPDATE … SET stock = stock - n WHERE id = … AND stock >= n`: zero affected rows means "not enough
 * stock". A NULL stock never matches, so a variant that does not track stock cannot be sold this way,
 * and neither can an archived one, even if a customer still has it in the cart.
 */
export async function decrementStock(
  executor: StockExecutor,
  input: DecrementStockInput,
): Promise<StockChangeResult> {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0 || input.quantity > MAX_INTEGER) {
    throw new RangeError(
      `quantity must be an integer from 1 to ${MAX_INTEGER}, got ${input.quantity}`,
    );
  }
  const isLive = isNull(productVariants.archivedAt);
  return changeStock(executor, input.variantId, -input.quantity, input.reason, input, isLive);
}

/** A manual correction in the admin app, logged with the reason `adjustment`. */
export async function adjustStock(
  executor: StockExecutor,
  input: AdjustStockInput,
): Promise<StockChangeResult> {
  if (!Number.isInteger(input.delta) || input.delta === 0 || Math.abs(input.delta) > MAX_INTEGER) {
    throw new RangeError(
      `delta must be a non-zero integer from -${MAX_INTEGER} to ${MAX_INTEGER}, got ${input.delta}`,
    );
  }
  return changeStock(executor, input.variantId, input.delta, "adjustment", input);
}

/**
 * Writes off all units left of a variant, so the log still adds up to its stock. Without units
 * (0 or NULL) it writes no movement. The caller must hold the lock on the variant's row, so a sale
 * cannot change `stock` in between.
 */
export async function writeOffStock(
  tx: Transaction,
  variant: { id: string; stock: number | null },
  reason: Extract<StockMovementReason, "variant_archived" | "availability_changed">,
  details: Pick<MovementDetails, "createdBy">,
): Promise<void> {
  if (!variant.stock) return;
  const result = await changeStock(tx, variant.id, -variant.stock, reason, details);
  if (!result.ok) throw new Error("The stock of a locked variant was not written off");
}

/**
 * Stops tracking stock on every variant of a product, archived ones included, when its availability
 * changes to one without stock. Units left are written off first, and then the stock becomes NULL.
 */
export async function stopTrackingStock(
  tx: Transaction,
  productId: string,
  details: Pick<MovementDetails, "createdBy">,
): Promise<void> {
  // Locked, so a sale cannot change the stock between the write-off and the NULL.
  const variants = await tx
    .select({ id: productVariants.id, stock: productVariants.stock })
    .from(productVariants)
    .where(eq(productVariants.productId, productId))
    .orderBy(productVariants.id)
    .for("update");
  for (const variant of variants) {
    await writeOffStock(tx, variant, "availability_changed", details);
  }
  await tx
    .update(productVariants)
    .set({ stock: null })
    .where(eq(productVariants.productId, productId));
}

/**
 * Starts tracking stock on every variant of a product, when its availability changes to one with
 * stock. It starts at 0 without a movement; the admin adjusts it as usual.
 */
export async function startTrackingStock(tx: Transaction, productId: string): Promise<void> {
  await tx
    .update(productVariants)
    .set({ stock: 0 })
    .where(and(eq(productVariants.productId, productId), isNull(productVariants.stock)));
}

async function changeStock(
  executor: StockExecutor,
  variantId: string,
  delta: number,
  reason: StockMovementReason,
  details: MovementDetails,
  condition?: SQL,
): Promise<StockChangeResult> {
  // On a transaction this is a savepoint, so a failed movement insert never leaves a changed stock.
  return executor.transaction(async (tx) => {
    const [variant] = await tx
      .update(productVariants)
      .set({ stock: sql`${productVariants.stock} + ${delta}` })
      // stock >= -delta: for a decrement of n that is `stock >= n`; an increase only needs a stock.
      .where(and(eq(productVariants.id, variantId), gte(productVariants.stock, -delta), condition))
      .returning({ stock: productVariants.stock });

    if (variant?.stock == null) return { ok: false, error: "not_enough_stock" };

    const [movement] = await tx
      .insert(stockMovements)
      .values({
        variantId,
        delta,
        reason,
        referenceId: details.referenceId,
        note: details.note,
        createdBy: details.createdBy,
      })
      .returning({ id: stockMovements.id });
    if (!movement) throw new Error("The stock movement was not written");

    return { ok: true, stock: variant.stock, movementId: movement.id };
  });
}
