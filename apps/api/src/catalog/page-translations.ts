// Names, slugs and texts per locale, stored the same way for categories, collections and products.
import {
  LOCALES,
  MAX_SLUG_LENGTH,
  slugify,
  truncateSlug,
  type Locale,
  type PageTranslation,
  type PageTranslationChanges,
  type PageTranslations,
  type ProductTranslation,
  type ProductTranslationChanges,
  type ProductTranslations,
} from "@knopagift/contracts";
import { HttpStatus } from "@nestjs/common";
import { and, eq, like, ne, or, type AnyColumn } from "drizzle-orm";
import type { Transaction } from "../db/database.tokens";
import { categoryTranslations, collectionTranslations, productTranslations } from "../db/schema";
import { SqlState, onSqlState } from "../db/sql-state";
import { ProblemException } from "../http/problem";
import { emptyToNull } from "./edits";

type TranslationRow = PageTranslation & { locale: Locale };

/** One of the three translation tables and the column that points at its owner. */
interface TranslationStore {
  table: typeof categoryTranslations | typeof collectionTranslations | typeof productTranslations;
  owner: AnyColumn;
  upsert(tx: Transaction, ownerId: string, row: TranslationRow): PromiseLike<unknown>;
}

export const categoryTranslationStore: TranslationStore = {
  table: categoryTranslations,
  owner: categoryTranslations.categoryId,
  upsert: (tx, categoryId, row) =>
    tx
      .insert(categoryTranslations)
      .values({ categoryId, ...row })
      .onConflictDoUpdate({
        target: [categoryTranslations.categoryId, categoryTranslations.locale],
        set: row,
      }),
};

export const collectionTranslationStore: TranslationStore = {
  table: collectionTranslations,
  owner: collectionTranslations.collectionId,
  upsert: (tx, collectionId, row) =>
    tx
      .insert(collectionTranslations)
      .values({ collectionId, ...row })
      .onConflictDoUpdate({
        target: [collectionTranslations.collectionId, collectionTranslations.locale],
        set: row,
      }),
};

const productTranslationStore: TranslationStore = {
  table: productTranslations,
  owner: productTranslations.productId,
  upsert: (tx, productId, row) =>
    tx
      .insert(productTranslations)
      .values({ productId, ...row })
      .onConflictDoUpdate({
        target: [productTranslations.productId, productTranslations.locale],
        set: row,
      }),
};

/**
 * Applies the changes of each locale. A slug the admin typed is used as it is, and refused when
 * another entity has it; a missing one stays as it was, so editing a name never breaks a link, or
 * is made from the name of a new translation.
 */
export async function savePageTranslations(
  tx: Transaction,
  store: TranslationStore,
  ownerId: string,
  changes: PageTranslationChanges,
): Promise<void> {
  const { table, owner } = store;
  for (const locale of LOCALES) {
    const change = changes[locale];
    if (change === undefined) continue;
    const ownRow = and(eq(owner, ownerId), eq(table.locale, locale));
    if (change === null) {
      await tx.delete(table).where(ownRow);
      continue;
    }

    const [current] = await tx
      .select({
        slug: table.slug,
        description: table.description,
        seoTitle: table.seoTitle,
        seoDescription: table.seoDescription,
      })
      .from(table)
      .where(ownRow);
    /** The text that was sent, or the stored one when it was left out. */
    const textOf = (field: "description" | "seoTitle" | "seoDescription"): string | null => {
      const value = emptyToNull(change[field]);
      return value === undefined ? (current?.[field] ?? null) : value;
    };
    const slug =
      change.slug ??
      current?.slug ??
      (await freeSlug(tx, store, ownerId, locale, slugify(change.name)));
    const row: TranslationRow = {
      locale,
      name: change.name,
      slug,
      description: textOf("description"),
      seoTitle: textOf("seoTitle"),
      seoDescription: textOf("seoDescription"),
    };
    await onSqlState(
      store.upsert(tx, ownerId, row),
      SqlState.uniqueViolation,
      () =>
        new ProblemException(HttpStatus.CONFLICT, "slug_taken", undefined, [
          `translations.${locale}.slug`,
        ]),
    );
  }
}

/** `savePageTranslations` for a product, whose translations also have a story. */
export async function saveProductTranslations(
  tx: Transaction,
  productId: string,
  changes: ProductTranslationChanges,
): Promise<void> {
  await savePageTranslations(tx, productTranslationStore, productId, changes);
  for (const locale of LOCALES) {
    const story = emptyToNull(changes[locale]?.story);
    if (story === undefined) continue;
    await tx
      .update(productTranslations)
      .set({ story })
      .where(
        and(eq(productTranslations.productId, productId), eq(productTranslations.locale, locale)),
      );
  }
}

/** `base`, or `base-2`, `base-3`, … when other entities already use it in this locale. */
async function freeSlug(
  tx: Transaction,
  { table, owner }: TranslationStore,
  ownerId: string,
  locale: Locale,
  base: string,
): Promise<string> {
  // Room for the suffix; a slug has no LIKE wildcards.
  const stem = truncateSlug(base, MAX_SLUG_LENGTH - 5);
  const rows = await tx
    .select({ slug: table.slug })
    .from(table)
    .where(
      and(
        ne(owner, ownerId),
        eq(table.locale, locale),
        or(eq(table.slug, base), like(table.slug, `${stem}-%`)),
      ),
    );
  const taken = new Set(rows.map((row) => row.slug));
  let candidate = base;
  for (let suffix = 2; taken.has(candidate); suffix += 1) candidate = `${stem}-${suffix}`;
  return candidate;
}

/** Rows of one entity as the contract's object per locale. */
export function toPageTranslations(rows: readonly TranslationRow[]): PageTranslations {
  return Object.fromEntries(
    rows.map(({ locale, name, slug, description, seoTitle, seoDescription }) => [
      locale,
      { name, slug, description, seoTitle, seoDescription },
    ]),
  );
}

export function toProductTranslations(
  rows: readonly (ProductTranslation & { locale: Locale })[],
): ProductTranslations {
  return Object.fromEntries(
    rows.map(({ locale, name, slug, description, story, seoTitle, seoDescription }) => [
      locale,
      { name, slug, description, story, seoTitle, seoDescription },
    ]),
  );
}
