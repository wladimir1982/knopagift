import type {
  AdminCollection,
  CreateCollectionRequest,
  ReorderCollectionsRequest,
  UpdateCollectionRequest,
} from "@knopagift/contracts";
import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import { eq, max } from "drizzle-orm";
import { assertRecentStepUp, type AdminSession } from "../admin-auth/admin-session";
import { DATABASE, type Database, type Transaction } from "../db/database.tokens";
import { collections } from "../db/schema";
import { SqlState, onSqlState } from "../db/sql-state";
import { ProblemException } from "../http/problem";
import { emptyToNull, reorder, requireFound, requireVersion } from "./edits";
import {
  collectionTranslationStore,
  savePageTranslations,
  toPageTranslations,
} from "./page-translations";
import { StorefrontCache } from "./storefront-revalidator";
import { addTags, collectionTags } from "./storefront-tags";

@Injectable()
export class CollectionsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly storefront: StorefrontCache,
  ) {}

  async list(): Promise<AdminCollection[]> {
    const rows = await this.db.query.collections.findMany({
      with: { translations: true },
      orderBy: { position: "asc", id: "asc" },
    });
    return rows.map(toCollection);
  }

  async get(id: string): Promise<AdminCollection> {
    return loadCollection(this.db, id);
  }

  async create(input: CreateCollectionRequest): Promise<AdminCollection> {
    const tags = new Set<string>();
    const collection = await this.db.transaction(async (tx) => {
      const [last] = await tx.select({ position: max(collections.position) }).from(collections);
      const [created] = await tx
        .insert(collections)
        .values({ ...collectionFields(input), position: (last?.position ?? -1) + 1 })
        .returning({ id: collections.id });
      if (!created) throw new Error("No collection was created");
      await savePageTranslations(tx, collectionTranslationStore, created.id, input.translations);
      addTags(tags, await collectionTags(tx, created.id));
      return loadCollection(tx, created.id);
    });
    this.storefront.changed(tags);
    return collection;
  }

  async update(id: string, input: UpdateCollectionRequest): Promise<AdminCollection> {
    const tags = new Set<string>();
    const collection = await this.db.transaction(async (tx) => {
      const current = requireVersion(await lockCollection(tx, id), input.version);
      addTags(tags, await collectionTags(tx, id));

      if (input.translations) {
        await savePageTranslations(tx, collectionTranslationStore, id, input.translations);
      }
      await onSqlState(
        tx
          .update(collections)
          .set({ ...collectionFields(input), version: current.version + 1 })
          .where(eq(collections.id, id)),
        // One end of the active range was sent and does not fit the stored other end.
        SqlState.checkViolation,
        () =>
          new ProblemException(HttpStatus.BAD_REQUEST, "validation_failed", undefined, [
            "activeTo",
          ]),
      );

      addTags(tags, await collectionTags(tx, id));
      return loadCollection(tx, id);
    });
    this.storefront.changed(tags);
    return collection;
  }

  async reorder(input: ReorderCollectionsRequest): Promise<void> {
    const tags = new Set<string>();
    await this.db.transaction(async (tx) => {
      const rows = await tx
        .select({ id: collections.id, position: collections.position })
        .from(collections)
        .orderBy(collections.id)
        .for("update");
      for (const { id, position } of reorder(rows, input.ids)) {
        await tx.update(collections).set({ position }).where(eq(collections.id, id));
        addTags(tags, await collectionTags(tx, id));
      }
    });
    this.storefront.changed(tags);
  }

  /** Irreversible, so it needs a recent passkey confirmation (ADR-0006). */
  async remove(session: AdminSession, id: string): Promise<void> {
    assertRecentStepUp(session, new Date());
    const tags = new Set<string>();
    await this.db.transaction(async (tx) => {
      requireFound(await lockCollection(tx, id));
      addTags(tags, await collectionTags(tx, id));
      await onSqlState(
        tx.delete(collections).where(eq(collections.id, id)),
        SqlState.restrictViolation,
        () => new ProblemException(HttpStatus.CONFLICT, "collection_in_use"),
      );
    });
    this.storefront.changed(tags);
  }
}

async function lockCollection(
  tx: Transaction,
  id: string,
): Promise<{ version: number } | undefined> {
  const [row] = await tx
    .select({ version: collections.version })
    .from(collections)
    .where(eq(collections.id, id))
    .for("update");
  return row;
}

/** Undefined fields are left out of the statement by Drizzle, so they do not change. */
function collectionFields(
  input: Pick<UpdateCollectionRequest, "season" | "activeFrom" | "activeTo">,
) {
  return {
    season: emptyToNull(input.season),
    activeFrom: toDate(input.activeFrom),
    activeTo: toDate(input.activeTo),
  };
}

function toDate(value: string | null | undefined): Date | null | undefined {
  return value ? new Date(value) : (value as null | undefined);
}

async function loadCollection(db: Database | Transaction, id: string): Promise<AdminCollection> {
  const row = await db.query.collections.findFirst({
    where: { id },
    with: { translations: true },
  });
  return toCollection(requireFound(row));
}

function toCollection(
  row: typeof collections.$inferSelect & { translations: Parameters<typeof toPageTranslations>[0] },
): AdminCollection {
  return {
    id: row.id,
    season: row.season,
    activeFrom: row.activeFrom?.toISOString() ?? null,
    activeTo: row.activeTo?.toISOString() ?? null,
    position: row.position,
    translations: toPageTranslations(row.translations),
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
