// How a product reads in a list: its name, price and stock in Ukrainian.
import { tracksStock, type AdminProductListItem, type Locale } from "@knopagift/contracts";
import { format, formatMoney } from "../i18n/format";
import { messages } from "../i18n/messages";

/** Ukrainian first; a product may still have only a Polish or an English name. */
const NAME_LOCALES = ["uk", "pl", "en"] as const satisfies readonly Locale[];

export interface ProductName {
  text: string;
  locale: Locale;
}

export function productName(names: Partial<Record<Locale, string | undefined>>): ProductName {
  for (const locale of NAME_LOCALES) {
    const text = names[locale];
    if (text) return { text, locale };
  }
  // The API keeps at least one translation of every product.
  return { text: messages.products.noName, locale: "uk" };
}

type Variants = Pick<AdminProductListItem, "variants">["variants"];

/** The lowest price; "from" when variants cost differently. */
export function priceText(variants: Variants): string {
  const prices = variants.flatMap(({ price }) => price ?? []);
  const [first] = prices;
  if (!first) return messages.products.noPrice;
  // Amounts in different currencies cannot be compared: the first variant's currency decides.
  const comparable = prices.filter(({ currency }) => currency === first.currency);
  const lowest = comparable.reduce((a, b) => (b.amount < a.amount ? b : a));
  const same = prices.every(
    ({ amount, currency }) => amount === lowest.amount && currency === lowest.currency,
  );
  const price = formatMoney(lowest);
  return same ? price : format(messages.products.priceFrom, { price });
}

function unitsOf(variants: Variants): number {
  return variants.reduce((sum, { stock }) => sum + (stock ?? 0), 0);
}

/** Stock is counted, but nothing is there: so it is with every new product. */
export function isOutOfStock({
  availability,
  variants,
}: Pick<AdminProductListItem, "availability" | "variants">): boolean {
  return tracksStock(availability) && unitsOf(variants) === 0;
}

/** Units in stock of all variants, or how the product is ordered when stock is not tracked. */
export function stockText({
  availability,
  variants,
}: Pick<AdminProductListItem, "availability" | "variants">): string {
  const label = messages.availabilities[availability];
  if (!tracksStock(availability)) return label;
  const units = unitsOf(variants);
  const stock = units
    ? format(messages.products.inStock, { units: String(units) })
    : messages.products.outOfStock;
  return availability === "one_of_a_kind" ? `${label} · ${stock}` : stock;
}
