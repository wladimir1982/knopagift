import { z } from "zod";

/** Storefront locales enabled at launch (docs/plan.md, section 5). Order is display order. */
export const LOCALES = ["pl", "en", "uk"] as const;

export type Locale = (typeof LOCALES)[number];

/** Polish is mandatory for Polish consumers and is the fallback locale. */
export const DEFAULT_LOCALE: Locale = "pl";

export const LocaleSchema = z.enum(LOCALES);

export function isLocale(value: unknown): value is Locale {
  return LocaleSchema.safeParse(value).success;
}
