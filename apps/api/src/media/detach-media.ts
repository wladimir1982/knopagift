import { and, eq, isNull, sql } from "drizzle-orm";
import type { Transaction } from "../db/database.tokens";
import { productMedia } from "../db/schema";

/**
 * Call before deleting a product. Its media is marked as deleted and stays without a product, so the
 * purge job still finds the keys of its public files.
 */
export async function detachMedia(tx: Transaction, productId: string): Promise<void> {
  const ofProduct = eq(productMedia.productId, productId);
  await tx.delete(productMedia).where(and(ofProduct, eq(productMedia.status, "pending")));
  await tx
    .update(productMedia)
    .set({ deletedAt: sql`now()`, isPrimary: false })
    .where(and(ofProduct, isNull(productMedia.deletedAt)));
}
