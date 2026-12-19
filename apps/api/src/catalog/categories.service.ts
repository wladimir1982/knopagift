import type {
  AdminCategory,
  CreateCategoryRequest,
  ReorderCategoriesRequest,
  UpdateCategoryRequest,
} from "@knopagift/contracts";
import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import { eq, inArray, isNull, max } from "drizzle-orm";
import { assertRecentStepUp, type AdminSession } from "../admin-auth/admin-session";
import { DATABASE, type Database, type Transaction } from "../db/database.tokens";
import { categories } from "../db/schema";
import { SqlState, onSqlState } from "../db/sql-state";
import { ProblemException } from "../http/problem";
import { reorder, requireFound, requireVersion } from "./edits";
import {
  categoryTranslationStore,
  savePageTranslations,
  toPageTranslations,
} from "./page-translations";
import { StorefrontCache } from "./storefront-revalidator";
import { addTags, categoryTags } from "./storefront-tags";

@Injectable()
export class CategoriesService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly storefront: StorefrontCache,
  ) {}

  async list(): Promise<AdminCategory[]> {
    const rows = await this.db.query.categories.findMany({
      with: { translations: true },
      orderBy: { position: "asc", id: "asc" },
    });
    return rows.map(toCategory);
  }

  async get(id: string): Promise<AdminCategory> {
    return loadCategory(this.db, id);
  }

  async create(input: CreateCategoryRequest): Promise<AdminCategory> {
    const tags = new Set<string>();
    const category = await this.db.transaction(async (tx) => {
      const parentId = input.parentId ?? null;
      if (parentId) {
        const [parent] = await lockCategories(tx, [parentId]);
        assertCanBeParent(parent);
      }
      const [created] = await tx
        .insert(categories)
        .values({ parentId, position: await nextPosition(tx, parentId) })
        .returning({ id: categories.id });
      if (!created) throw new Error("No category was created");
      await savePageTranslations(tx, categoryTranslationStore, created.id, input.translations);
      addTags(tags, await categoryTags(tx, created.id));
      return loadCategory(tx, created.id);
    });
    this.storefront.changed(tags);
    return category;
  }

  async update(id: string, input: UpdateCategoryRequest): Promise<AdminCategory> {
    const tags = new Set<string>();
    const category = await this.db.transaction(async (tx) => {
      const locked = await lockCategories(tx, input.parentId ? [id, input.parentId] : [id]);
      const current = requireVersion(
        locked.find((row) => row.id === id),
        input.version,
      );
      addTags(tags, await categoryTags(tx, id));

      let { parentId, position } = current;
      if (input.parentId !== undefined && input.parentId !== parentId) {
        parentId = input.parentId;
        if (parentId) {
          assertCanBeParent(locked.find((row) => row.id === parentId && row.id !== id));
          // Its subcategories would become a third level. The lock on this row keeps new ones out.
          const [child] = await tx
            .select({ id: categories.id })
            .from(categories)
            .where(eq(categories.parentId, id))
            .limit(1);
          if (child) throw invalidParent();
        }
        position = await nextPosition(tx, parentId);
      }
      if (input.translations) {
        await savePageTranslations(tx, categoryTranslationStore, id, input.translations);
      }
      await tx
        .update(categories)
        .set({ parentId, position, version: current.version + 1 })
        .where(eq(categories.id, id));

      addTags(tags, await categoryTags(tx, id));
      return loadCategory(tx, id);
    });
    this.storefront.changed(tags);
    return category;
  }

  async reorder(input: ReorderCategoriesRequest): Promise<void> {
    const tags = new Set<string>();
    await this.db.transaction(async (tx) => {
      const siblings = await tx
        .select({ id: categories.id, position: categories.position })
        .from(categories)
        .where(childrenOf(input.parentId))
        .orderBy(categories.id)
        .for("update");
      for (const { id, position } of reorder(siblings, input.ids)) {
        await tx.update(categories).set({ position }).where(eq(categories.id, id));
        addTags(tags, await categoryTags(tx, id));
      }
    });
    this.storefront.changed(tags);
  }

  /** Irreversible, so it needs a recent passkey confirmation (ADR-0006). */
  async remove(session: AdminSession, id: string): Promise<void> {
    assertRecentStepUp(session, new Date());
    const tags = new Set<string>();
    await this.db.transaction(async (tx) => {
      addTags(tags, await categoryTags(tx, id));
      const deleted = await onSqlState(
        tx.delete(categories).where(eq(categories.id, id)).returning({ id: categories.id }),
        SqlState.restrictViolation,
        () => new ProblemException(HttpStatus.CONFLICT, "category_in_use"),
      );
      requireFound(deleted[0]);
    });
    this.storefront.changed(tags);
  }
}

/** Locks the rows in id order, so two moves that involve the same categories never deadlock. */
function lockCategories(tx: Transaction, ids: string[]) {
  return tx
    .select({
      id: categories.id,
      parentId: categories.parentId,
      position: categories.position,
      version: categories.version,
    })
    .from(categories)
    .where(inArray(categories.id, ids))
    .orderBy(categories.id)
    .for("update");
}

function invalidParent(): ProblemException {
  return new ProblemException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    "category_parent_invalid",
    undefined,
    ["parentId"],
  );
}

/** Only a top-level category can have subcategories: at most two levels (docs/plan.md). */
function assertCanBeParent(parent: { parentId: string | null } | undefined): void {
  if (!parent || parent.parentId !== null) throw invalidParent();
}

function childrenOf(parentId: string | null) {
  return parentId ? eq(categories.parentId, parentId) : isNull(categories.parentId);
}

async function nextPosition(tx: Transaction, parentId: string | null): Promise<number> {
  const [last] = await tx
    .select({ position: max(categories.position) })
    .from(categories)
    .where(childrenOf(parentId));
  return (last?.position ?? -1) + 1;
}

async function loadCategory(db: Database | Transaction, id: string): Promise<AdminCategory> {
  const row = await db.query.categories.findFirst({
    where: { id },
    with: { translations: true },
  });
  return toCategory(requireFound(row));
}

function toCategory(
  row: typeof categories.$inferSelect & { translations: Parameters<typeof toPageTranslations>[0] },
): AdminCategory {
  return {
    id: row.id,
    parentId: row.parentId,
    position: row.position,
    translations: toPageTranslations(row.translations),
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
