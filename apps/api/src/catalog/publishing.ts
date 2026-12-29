import {
  LOCALES,
  tracksStock,
  type AdminAddonGroup,
  type AdminProduct,
  type ProductStatus,
} from "@knopagift/contracts";
import { HttpStatus } from "@nestjs/common";
import { ProblemException } from "../http/problem";
import { assertOneOfAKind, oneOfAKindViolations } from "./one-of-a-kind";

/** The parts of a product the publishing rules look at. */
export type PublishableProduct = Pick<
  AdminProduct,
  | "kind"
  | "availability"
  | "leadTimeDays"
  | "categoryId"
  | "translations"
  | "variants"
  | "addonGroups"
>;

/** Picks the add-on groups that must have a choice customers can pick. */
type GroupFilter = (group: AdminAddonGroup) => boolean;

const NO_GROUPS: GroupFilter = () => false;
const EVERY_GROUP: GroupFilter = () => true;

/**
 * What a product still needs before customers may see it, as field paths; empty when it can be
 * published. Polish is mandatory (docs/plan.md, section 5); the label of an add-on group is in every
 * locale (ADR-0017). An accessory needs no category.
 *
 * Choices are checked only in the groups `needsChoices` picks (#70): publishing checks every group and
 * an edit of a group checks that one. Archiving an accessory may empty a group of a published product,
 * and that must not block its other edits; the storefront hides such a group.
 */
export function publishingGaps(
  product: PublishableProduct,
  needsChoices: GroupFilter = NO_GROUPS,
): string[] {
  const gaps: string[] = [];
  if (!product.translations.pl?.name) gaps.push("translations.pl.name");
  if (!product.translations.pl?.slug) gaps.push("translations.pl.slug");
  if (product.kind === "product" && product.categoryId === null) gaps.push("categoryId");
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
  for (const group of product.addonGroups) {
    for (const locale of LOCALES) {
      if (!group.labels[locale]) gaps.push(`addonGroups.${group.id}.labels.${locale}`);
    }
    if (needsChoices(group) && !group.choices.some((choice) => choice.offered)) {
      gaps.push(`addonGroups.${group.id}.choices`);
    }
  }
  return gaps;
}

export function assertPublishable(product: PublishableProduct, needsChoices?: GroupFilter): void {
  const gaps = publishingGaps(product, needsChoices);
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
 * The last gate before the storefront: the publishing rules and the one-of-a-kind limit (#59), so a
 * product that an import or a migration broke is never published. Edits of a published product check
 * `assertPublishable` only: removing extra variants one by one must stay possible.
 */
export function assertReadyForStorefront(product: PublishableProduct): void {
  assertOneOfAKind(product);
  assertPublishable(product, EVERY_GROUP);
}

/**
 * Whether a restored product can be hidden instead of a draft. It follows the rules of a hidden
 * product, so add-on choices are not checked: publishing it does that.
 */
export function isReadyForStorefront(product: PublishableProduct): boolean {
  return oneOfAKindViolations(product).length === 0 && publishingGaps(product).length === 0;
}

/**
 * A published product, and a hidden one, which can be published again at any moment, must keep
 * following the publishing rules after every edit. Drafts are free to be incomplete.
 */
export function mustStayPublishable(status: ProductStatus): boolean {
  return status === "published" || status === "hidden";
}
