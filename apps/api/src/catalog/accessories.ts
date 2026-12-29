// Rules of accessories (ADR-0017, #70): products that are only sold as part of another product.
import {
  isAccessoryAvailability,
  type AdminProduct,
  type Availability,
  type ProductKind,
} from "@knopagift/contracts";
import { HttpStatus } from "@nestjs/common";
import { ProblemException } from "../http/problem";

/**
 * Refuses an accessory with an availability customers cannot order it by, or in a collection: it is
 * never listed.
 */
export function assertAccessoryRules(
  product: { kind: ProductKind; availability: Availability },
  collectionIds: AdminProduct["collectionIds"] = [],
): void {
  if (product.kind !== "accessory") return;
  if (!isAccessoryAvailability(product.availability)) {
    throw refused("accessory_availability_not_allowed", "availability");
  }
  if (collectionIds.length > 0) {
    throw refused("accessory_collections_not_allowed", "collectionIds");
  }
}

function refused(
  code: "accessory_availability_not_allowed" | "accessory_collections_not_allowed",
  field: string,
): ProblemException {
  return new ProblemException(HttpStatus.UNPROCESSABLE_ENTITY, code, undefined, [field]);
}
