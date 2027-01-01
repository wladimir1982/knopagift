import type { Money } from "@knopagift/contracts";

/** Replaces `{name}` placeholders in a message. */
export function format(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (placeholder, name: string) => values[name] ?? placeholder);
}

const dateTime = new Intl.DateTimeFormat("uk", { dateStyle: "medium", timeStyle: "short" });

/** An ISO 8601 time from the API, in the device's time zone. */
export function formatDateTime(iso: string): string {
  return dateTime.format(new Date(iso));
}

/** Integer minor units and a currency. Every currency of the shop has two decimals. */
export function formatMoney({ amount, currency }: Money): string {
  return new Intl.NumberFormat("uk", {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
  }).format(amount / 100);
}
