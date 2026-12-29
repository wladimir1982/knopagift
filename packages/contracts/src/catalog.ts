import { z } from "zod";

/**
 * Product lifecycle (docs/plan.md, section 4): draft → published → hidden → archived. Only drafts
 * can be deleted; published products are archived because orders reference them.
 */
export const PRODUCT_STATUSES = ["draft", "published", "hidden", "archived"] as const;

export const ProductStatusSchema = z.enum(PRODUCT_STATUSES);

export type ProductStatus = z.infer<typeof ProductStatusSchema>;

/**
 * What a product is (ADR-0017). An `accessory` (a bed, glasses, a gift box) is never sold alone: it
 * is offered by products through add-on groups and never appears in storefront listings.
 */
export const PRODUCT_KINDS = ["product", "accessory"] as const;

export const ProductKindSchema = z.enum(PRODUCT_KINDS);

export type ProductKind = z.infer<typeof ProductKindSchema>;

/**
 * How a customer gets the product (docs/plan.md, section 4). `in_stock` and `one_of_a_kind` track
 * stock on every variant; `made_to_order` and `on_request` do not (their variants have no stock).
 */
export const AVAILABILITIES = ["in_stock", "one_of_a_kind", "made_to_order", "on_request"] as const;

export const AvailabilitySchema = z.enum(AVAILABILITIES);

export type Availability = z.infer<typeof AvailabilitySchema>;

/**
 * The availabilities an accessory may have (#70): a customer picks it together with a toy, so it is
 * either there or made to order. A unique accessory is `in_stock` with a stock of 1.
 */
export const ACCESSORY_AVAILABILITIES = [
  "in_stock",
  "made_to_order",
] as const satisfies readonly Availability[];

export function isAccessoryAvailability(availability: Availability): boolean {
  return (ACCESSORY_AVAILABILITIES as readonly Availability[]).includes(availability);
}

/** Availabilities whose variants carry a stock count. */
export const STOCK_TRACKED_AVAILABILITIES = [
  "in_stock",
  "one_of_a_kind",
] as const satisfies readonly Availability[];

export function tracksStock(availability: Availability): boolean {
  return (STOCK_TRACKED_AVAILABILITIES as readonly Availability[]).includes(availability);
}

/**
 * Why a variant's stock changed (ADR-0005). One stock count is shared by online orders, B2B orders
 * and craft fairs (E8); `adjustment` is a manual correction in the admin app. The last two write off
 * the units left when a variant is archived or its product stops tracking stock (#59).
 */
export const STOCK_MOVEMENT_REASONS = [
  "order",
  "fair_taken",
  "fair_returned",
  "fair_sold",
  "adjustment",
  "variant_archived",
  "availability_changed",
] as const;

export const StockMovementReasonSchema = z.enum(STOCK_MOVEMENT_REASONS);

export type StockMovementReason = z.infer<typeof StockMovementReasonSchema>;
