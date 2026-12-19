import { tracksStock, type AdminProduct, type ProductStatus } from "@knopagift/contracts";
import { HttpStatus } from "@nestjs/common";
import { ProblemException } from "../http/problem";

/** The parts of a product the publishing rules look at. */
export type PublishableProduct = Pick<
  AdminProduct,
  "availability" | "leadTimeDays" | "categoryId" | "translations" | "variants"
>;

/**
 * What a product still needs before customers may see it, as field paths; empty when it can be
 * published. Polish is mandatory (docs/plan.md, section 5).
 */
export function publishingGaps(product: PublishableProduct): string[] {
  const gaps: string[] = [];
  if (!product.translations.pl?.name) gaps.push("translations.pl.name");
  if (!product.translations.pl?.slug) gaps.push("translations.pl.slug");
  if (product.categoryId === null) gaps.push("categoryId");
  if (product.availability === "made_to_order" && product.leadTimeDays === null) {
    gaps.push("leadTimeDays");
  }
  if (product.variants.length === 0) gaps.push("variants");
  for (const variant of product.variants) {
    if (!variant.price || variant.price.amount <= 0) gaps.push(`variants.${variant.id}.price`);
    if (tracksStock(product.availability) && variant.stock === null) {
      gaps.push(`variants.${variant.id}.stock`);
    }
  }
  return gaps;
}

export function assertPublishable(product: PublishableProduct): void {
  const gaps = publishingGaps(product);
  if (gaps.length > 0) {
    throw new ProblemException(
      HttpStatus.UNPROCESSABLE_ENTITY,
      "product_not_publishable",
      undefined,
      gaps,
    );
  }
}

/**
 * A published product, and a hidden one, which can be published again at any moment, must keep
 * following the publishing rules after every edit. Drafts are free to be incomplete.
 */
export function mustStayPublishable(status: ProductStatus): boolean {
  return status === "published" || status === "hidden";
}
