// Slugs: the per-locale part of a storefront URL (ADR-0005). Latin letters only in every locale, so
// a copied link stays readable instead of turning into `%D0%B2…`.
import { z } from "zod";

export const MAX_SLUG_LENGTH = 100;

/** Lower-case Latin letters and digits in groups joined by single hyphens, e.g. `viazanyi-kit`. */
export const SlugSchema = z
  .string()
  .min(1)
  .max(MAX_SLUG_LENGTH)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

/**
 * Official Ukrainian transliteration: Cabinet of Ministers resolution No. 55 of 27 January 2010.
 * The soft sign and the apostrophe are not written.
 */
const UKRAINIAN: Readonly<Record<string, string>> = {
  а: "a",
  б: "b",
  в: "v",
  г: "h",
  ґ: "g",
  д: "d",
  е: "e",
  є: "ie",
  ж: "zh",
  з: "z",
  и: "y",
  і: "i",
  ї: "i",
  й: "i",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "kh",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ь: "",
  ю: "iu",
  я: "ia",
};

/** The same resolution: these letters are written differently at the beginning of a word. */
const UKRAINIAN_WORD_START: Readonly<Record<string, string>> = {
  є: "ye",
  ї: "yi",
  й: "y",
  ю: "yu",
  я: "ya",
};

/** Latin letters that Unicode does not decompose into a base letter and a diacritic. */
const LATIN: Readonly<Record<string, string>> = {
  ł: "l",
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  đ: "d",
};

/**
 * A slug made from a name in any storefront locale: Ukrainian is transliterated, Polish and other
 * Latin letters lose their diacritics, everything else separates words. Empty when the name has no
 * letter or digit it can write (an emoji, say).
 */
export function slugify(name: string): string {
  const latin = name
    // Composed first: `й` and `ї` typed as a letter plus a combining mark are the same letters.
    .normalize("NFC")
    .toLowerCase()
    // Inside a word an apostrophe is not written: сім'я → simia, Anna's → annas.
    .replace(/['’ʼ‘`´]/g, "")
    .replace(/зг/g, "zgh")
    .replace(/(?<![\p{L}\p{M}])[єїйюя]/gu, (letter) => UKRAINIAN_WORD_START[letter] ?? letter)
    .replace(/\p{L}/gu, (letter) => UKRAINIAN[letter] ?? LATIN[letter] ?? letter)
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
  return truncateSlug(latin.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""), MAX_SLUG_LENGTH);
}

/** Shortens a slug to at most `maxLength` characters, at a hyphen when there is one. */
export function truncateSlug(slug: string, maxLength: number): string {
  if (slug.length <= maxLength) return slug;
  const cut = slug.slice(0, maxLength + 1);
  const hyphen = cut.lastIndexOf("-");
  return hyphen > 0 ? cut.slice(0, hyphen) : slug.slice(0, maxLength);
}
