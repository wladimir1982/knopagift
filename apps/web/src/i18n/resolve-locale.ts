import { DEFAULT_LOCALE, isLocale, type Locale } from "@knopagift/contracts";

/** Cookie that stores the visitor's manual language choice. */
export const LOCALE_COOKIE = "locale";

export interface LocaleSources {
  /** Value of the {@link LOCALE_COOKIE} cookie, if any. */
  cookie?: string | undefined;
  /** Raw `Accept-Language` request header, if any. */
  acceptLanguage?: string | null | undefined;
}

/**
 * Picks the storefront locale: cookie (manual choice) → `Accept-Language` → Polish.
 * Geolocation is never used (docs/plan.md, section 5).
 */
export function resolveLocale({ cookie, acceptLanguage }: LocaleSources): Locale {
  if (isLocale(cookie)) return cookie;
  return matchAcceptLanguage(acceptLanguage) ?? DEFAULT_LOCALE;
}

/** Returns the supported locale the browser prefers most, matching on the primary language subtag. */
export function matchAcceptLanguage(header: string | null | undefined): Locale | undefined {
  if (!header) return undefined;

  const ranges = header
    .split(",")
    .map((part, index) => {
      const [tag = "", ...params] = part.trim().split(";");
      const qParam = params.map((param) => param.trim()).find((param) => param.startsWith("q="));
      const quality = qParam === undefined ? 1 : Number(qParam.slice(2));
      return {
        tag: tag.trim().toLowerCase(),
        quality: Number.isFinite(quality) ? quality : 0,
        index,
      };
    })
    .filter((range) => range.tag !== "" && range.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index);

  for (const { tag } of ranges) {
    const primary = tag.split("-")[0];
    if (isLocale(primary)) return primary;
  }
  return undefined;
}
