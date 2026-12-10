import type { Locale } from "@knopagift/contracts";
import type pl from "./dictionaries/pl.json";

/** Polish is the reference dictionary: every other locale must provide the same keys. */
export type Dictionary = typeof pl;

const loaders: Record<Locale, () => Promise<Dictionary>> = {
  pl: () => import("./dictionaries/pl.json").then((module) => module.default),
  en: () => import("./dictionaries/en.json").then((module) => module.default),
  uk: () => import("./dictionaries/uk.json").then((module) => module.default),
};

export function getDictionary(locale: Locale): Promise<Dictionary> {
  return loaders[locale]();
}
