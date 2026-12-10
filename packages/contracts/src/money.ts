import { z } from "zod";

export const CURRENCIES = ["PLN", "EUR"] as const;

export const CurrencySchema = z.enum(CURRENCIES);

export type Currency = z.infer<typeof CurrencySchema>;

/** Money is always integer minor units plus a currency code, e.g. `{ amount: 4200, currency: "PLN" }`. */
export const MoneySchema = z.object({
  amount: z.number().int(),
  currency: CurrencySchema,
});

export type Money = z.infer<typeof MoneySchema>;
