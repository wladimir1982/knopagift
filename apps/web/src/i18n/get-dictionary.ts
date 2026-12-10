import type { Locale } from "@knopagift/contracts";

/** Polish is the reference dictionary: every other locale must provide the same keys. */
export type Dictionary = typeof import("./dictionaries/pl.json");

const loaders: Record<Locale, () => Promise<Dictionary>> = {
  pl: () => import("./dictionaries/pl.json").then((module) => module.default),
  en: () => import("./dictionaries/en.json").then((module) => module.default),
  uk: () => import("./dictionaries/uk.json").then((module) => module.default),
};

export function getDictionary(locale: Locale): Promise<Dictionary> {
  return loaders[locale]();
}
