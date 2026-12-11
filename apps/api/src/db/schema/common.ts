// Enums shared by every schema module, from packages/contracts (ADR-0005).
import { CURRENCIES, LOCALES } from "@knopagift/contracts";
import { pgEnum } from "drizzle-orm/pg-core";

/** Storefront locales. Adding one is a migration (ALTER TYPE … ADD VALUE). */
export const localeEnum = pgEnum("locale", LOCALES);

/** Currencies. Money is integer minor units next to one of these. */
export const currencyEnum = pgEnum("currency", CURRENCIES);
