// One of a kind (#59): a `one_of_a_kind` product has exactly one live variant, and its stock is 0 or
// 1. That it has at least one is the rule for every product; here is the upper limit.
//
// Check it while the product is locked (`lockProduct`): everything that adds a variant or units takes
// that lock first, so two changes cannot pass together. Orders only take units and need no check. Fair
// returns (E8) add units, so they will have to check it too.
import type { AdminProduct } from "@knopagift/contracts";
import { HttpStatus } from "@nestjs/common";
import { ProblemException } from "../http/problem";

const MAX_STOCK = 1;

/** Refuses a product that breaks the rule, listing everything to fix as field paths. */
export function assertOneOfAKind(product: Pick<AdminProduct, "availability" | "variants">): void {
  if (product.availability !== "one_of_a_kind") return;
  const fields = product.variants
    .filter((variant) => (variant.stock ?? 0) > MAX_STOCK)
    .map((variant) => stockField(variant.id));
  if (product.variants.length > 1) fields.unshift("variants");
  if (fields.length > 0) throw limitExceeded(fields);
}

/** Refuses to add units above the limit. Removing units is always allowed. */
export function assertOneOfAKindAdjustment(
  product: Pick<AdminProduct, "availability">,
  variant: { id: string; stock: number },
  delta: number,
): void {
  if (product.availability !== "one_of_a_kind") return;
  if (delta > 0 && variant.stock + delta > MAX_STOCK) throw limitExceeded([stockField(variant.id)]);
}

function stockField(variantId: string): string {
  return `variants.${variantId}.stock`;
}

function limitExceeded(fields: string[]): ProblemException {
  return new ProblemException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    "one_of_a_kind_limit",
    undefined,
    fields,
  );
}
