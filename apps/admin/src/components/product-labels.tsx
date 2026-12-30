// What the product list and the product page both show.
import type { ProductStatus } from "@knopagift/contracts";
import { Badge, type BadgeTone } from "@knopagift/ui";
import { messages } from "../i18n/messages";
import type { ProductName } from "../products/texts";

const STATUS_TONES: Record<ProductStatus, BadgeTone> = {
  draft: "accent",
  published: "success",
  hidden: "neutral",
  archived: "neutral",
};

export function StatusBadge({ status }: { status: ProductStatus }) {
  return <Badge tone={STATUS_TONES[status]}>{messages.productStatuses[status]}</Badge>;
}

/** Shown when the name is not Ukrainian because there is no Ukrainian one yet. */
export function NoUkrainianBadge({ name }: { name: ProductName }) {
  return name.locale === "uk" ? null : <Badge>{messages.products.noUkrainian}</Badge>;
}
