import { describe, expect, it } from "vitest";
import { MAX_SLUG_LENGTH, SlugSchema, slugify, truncateSlug } from "./index.js";

describe("slugify", () => {
  it.each([
    // Examples from the resolution of the Cabinet of Ministers No. 55 (2010).
    ["Алушта", "alushta"],
    ["Згорани", "zghorany"],
    ["Розгон", "rozghon"],
    ["Єнакієве", "yenakiieve"],
    ["Гаєвич", "haievych"],
    ["Їжакевич", "yizhakevych"],
    ["Кадиївка", "kadyivka"],
    ["Йосипівка", "yosypivka"],
    ["Стрий", "stryi"],
    ["Юрій", "yurii"],
    ["Корюківка", "koriukivka"],
    ["Яготин", "yahotyn"],
    ["Костянтин", "kostiantyn"],
    ["Ґалаґан", "galagan"],
    ["Гоща", "hoshcha"],
    ["Знам'янка", "znamianka"],
    ["Русь", "rus"],
  ])("transliterates Ukrainian: %s → %s", (name, slug) => {
    expect(slugify(name)).toBe(slug);
  });

  it("applies the word-start rule to every word, hyphenated ones included", () => {
    expect(slugify("В'язаний кіт Єви")).toBe("viazanyi-kit-yevy");
    expect(slugify("червоно-ялинкова іграшка")).toBe("chervono-yalynkova-ihrashka");
    // Typographic and modifier-letter apostrophes do not start a word either.
    expect(slugify("сім’я")).toBe("simia");
    expect(slugify("сімʼя")).toBe("simia");
  });

  it("strips Polish diacritics", () => {
    expect(slugify("Zażółć gęślą jaźń")).toBe("zazolc-gesla-jazn");
    expect(slugify("ŁÓDŹ")).toBe("lodz");
  });

  it("reads decomposed letters like composed ones", () => {
    expect(slugify("Їжачок Йосип".normalize("NFD"))).toBe("yizhachok-yosyp");
    expect(slugify("Żółw".normalize("NFD"))).toBe("zolw");
  });

  it("joins words with single hyphens and drops everything else", () => {
    expect(slugify("  Anna's  doll — 25 cm (red) 🎁 ")).toBe("annas-doll-25-cm-red");
  });

  it("is empty when the name has nothing to write", () => {
    expect(slugify("🎁 — !")).toBe("");
  });

  it("is always a valid slug, however long the name is", () => {
    for (const name of ["щ".repeat(200), "Їжак ".repeat(40), "A".repeat(200)]) {
      const slug = slugify(name);
      expect(slug.length).toBeLessThanOrEqual(MAX_SLUG_LENGTH);
      expect(SlugSchema.safeParse(slug).success).toBe(true);
    }
  });
});

describe("truncateSlug", () => {
  it("cuts at a hyphen when it can", () => {
    expect(truncateSlug("red-knitted-cat", 11)).toBe("red-knitted");
    expect(truncateSlug("red-knitted-cat", 10)).toBe("red");
    expect(truncateSlug("redknittedcat", 5)).toBe("redkn");
  });
});

describe("SlugSchema", () => {
  it("accepts only Latin groups joined by single hyphens", () => {
    expect(SlugSchema.safeParse("test-product-1").success).toBe(true);
    for (const slug of ["", "Test", "кіт", "a--b", "-a", "a-", "a b", "a_b", "a\n"]) {
      expect(SlugSchema.safeParse(slug).success, JSON.stringify(slug)).toBe(false);
    }
  });
});
