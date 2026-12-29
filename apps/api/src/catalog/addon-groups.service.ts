// Add-on groups of a product (ADR-0017, #70): which accessories it offers, and by what rules.
import {
  LOCALES,
  type AdminProduct,
  type CreateAddonGroupRequest,
  type ReorderAddonGroupsRequest,
  type UpdateAddonGroupRequest,
} from "@knopagift/contracts";
import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import { and, eq, inArray, isNull, ne, notInArray, sql } from "drizzle-orm";
import { DATABASE, type Database, type Transaction } from "../db/database.tokens";
import {
  productAddonChoices,
  productAddonGroups,
  productAddonGroupTranslations,
  products,
  productVariants,
} from "../db/schema";
import { SqlState, onSqlState } from "../db/sql-state";
import { ProblemException } from "../http/problem";
import { reorder, requireFound } from "./edits";
import { loadProduct, lockAccessories, lockProductForEdit } from "./product.repository";
import { assertPublishable, mustStayPublishable } from "./publishing";
import { StorefrontCache } from "./storefront-revalidator";
import { addTags, productTags } from "./storefront-tags";

interface GroupPosition {
  id: string;
  position: number;
}

@Injectable()
export class AddonGroupsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly storefront: StorefrontCache,
  ) {}

  /** Adds a group after the others. */
  async add(productId: string, input: CreateAddonGroupRequest): Promise<AdminProduct> {
    return this.edit(productId, input.version, async (tx, groups) => {
      const [group] = await tx
        .insert(productAddonGroups)
        .values({
          productId,
          position: Math.max(-1, ...groups.map(({ position }) => position)) + 1,
          ...ruleFields(input),
        })
        .returning({ id: productAddonGroups.id });
      if (!group) throw new Error("No add-on group was created");
      await saveLabels(tx, group.id, input.labels);
      if (input.variantIds) await replaceChoices(tx, group.id, input.variantIds);
      return group.id;
    });
  }

  async update(
    productId: string,
    groupId: string,
    input: UpdateAddonGroupRequest,
  ): Promise<AdminProduct> {
    return this.edit(productId, input.version, async (tx, groups) => {
      requireFound(groups.find(({ id }) => id === groupId));
      const rules = ruleFields(input);
      if (Object.keys(rules).length > 0) {
        await tx.update(productAddonGroups).set(rules).where(eq(productAddonGroups.id, groupId));
      }
      await saveLabels(tx, groupId, input.labels);
      if (input.variantIds) await replaceChoices(tx, groupId, input.variantIds);
      return groupId;
    });
  }

  async reorder(productId: string, input: ReorderAddonGroupsRequest): Promise<AdminProduct> {
    return this.edit(productId, input.version, async (tx, groups) => {
      for (const { id, position } of reorder(groups, input.ids)) {
        await tx.update(productAddonGroups).set({ position }).where(eq(productAddonGroups.id, id));
      }
    });
  }

  /** Removes a group with its choices. The accessories stay, so it needs no step-up. */
  async remove(productId: string, groupId: string, version: number): Promise<AdminProduct> {
    return this.edit(productId, version, async (tx, groups) => {
      requireFound(groups.find(({ id }) => id === groupId));
      await tx.delete(productAddonGroups).where(eq(productAddonGroups.id, groupId));
    });
  }

  /**
   * Runs one change of a product's groups under its version, rules and cache tags. `change` returns
   * the group it filled in: only that one must have a choice customers can pick, so a group that an
   * archived accessory emptied does not block work on the others.
   */
  private async edit(
    productId: string,
    version: number,
    change: (tx: Transaction, groups: GroupPosition[]) => Promise<string | void>,
  ): Promise<AdminProduct> {
    const tags = new Set<string>();
    const result = await this.db.transaction(async (tx) => {
      const product = await lockProductForEdit(tx, productId, version);
      if (product.kind === "accessory") {
        throw new ProblemException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          "accessory_addon_groups_not_allowed",
        );
      }
      const groups = await tx
        .select({ id: productAddonGroups.id, position: productAddonGroups.position })
        .from(productAddonGroups)
        .where(eq(productAddonGroups.productId, productId));
      const editedId = await change(tx, groups);
      await tx
        .update(products)
        .set({ version: product.version + 1 })
        .where(eq(products.id, productId));
      const changed = await loadProduct(tx, productId);
      if (mustStayPublishable(product.status)) {
        assertPublishable(changed, (group) => group.id === editedId);
      }
      addTags(tags, await productTags(tx, productId));
      return changed;
    });
    this.storefront.changed(tags);
    return result;
  }
}

/** Only the rules that were sent: the others keep their value, or get the column's default. */
function ruleFields({ maxChoices, maxQuantity, required }: UpdateAddonGroupRequest) {
  return {
    ...(maxChoices === undefined ? {} : { maxChoices }),
    ...(maxQuantity === undefined ? {} : { maxQuantity }),
    ...(required === undefined ? {} : { required }),
  };
}

async function saveLabels(
  tx: Transaction,
  groupId: string,
  labels: UpdateAddonGroupRequest["labels"],
): Promise<void> {
  const table = productAddonGroupTranslations;
  for (const locale of LOCALES) {
    const label = labels?.[locale];
    if (label === undefined) continue;
    if (label === null) {
      await tx.delete(table).where(and(eq(table.groupId, groupId), eq(table.locale, locale)));
    } else {
      await tx
        .insert(table)
        .values({ groupId, locale, label })
        .onConflictDoUpdate({ target: [table.groupId, table.locale], set: { label } });
    }
  }
}

/**
 * Makes `variantIds` the group's choices, in this order. A variant that was already offered keeps
 * its choice id, and stays allowed after it was archived: the client sends back what it was given.
 */
async function replaceChoices(
  tx: Transaction,
  groupId: string,
  variantIds: readonly string[],
): Promise<void> {
  const repeated = variantIds.flatMap((id, index) =>
    variantIds.indexOf(id) < index ? [`variantIds.${index}`] : [],
  );
  if (repeated.length > 0) {
    throw new ProblemException(
      HttpStatus.UNPROCESSABLE_ENTITY,
      "addon_choice_duplicate",
      undefined,
      repeated,
    );
  }

  const inGroup = eq(productAddonChoices.groupId, groupId);
  const current = await tx
    .select({ variantId: productAddonChoices.variantId })
    .from(productAddonChoices)
    .where(inGroup);
  const known = new Set(current.map(({ variantId }) => variantId));
  const added = variantIds.filter((id) => !known.has(id));
  const allowed = new Set([...known, ...(await lockAccessoryVariants(tx, added))]);
  const refused = variantIds.flatMap((id, index) =>
    allowed.has(id) ? [] : [`variantIds.${index}`],
  );
  if (refused.length > 0) throw notAccessory(refused);

  await tx
    .delete(productAddonChoices)
    .where(
      and(
        inGroup,
        variantIds.length > 0
          ? notInArray(productAddonChoices.variantId, [...variantIds])
          : undefined,
      ),
    );
  if (variantIds.length === 0) return;
  await onSqlState(
    tx
      .insert(productAddonChoices)
      .values(variantIds.map((variantId, position) => ({ groupId, variantId, position })))
      .onConflictDoUpdate({
        target: [productAddonChoices.groupId, productAddonChoices.variantId],
        set: { position: sql`excluded.position` },
      }),
    // A safety net: the locked accessories cannot lose a variant between the check and this insert.
    SqlState.foreignKeyViolation,
    () => notAccessory(["variantIds"]),
  );
}

/**
 * Which of the variants can be offered: live ones of accessories that are not archived. A draft
 * accessory is fine; customers see the choice once it is published.
 *
 * The accessories are locked first and read in a second statement, which sees what a change that held
 * the lock has committed.
 */
async function lockAccessoryVariants(tx: Transaction, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  await lockAccessories(
    tx,
    tx
      .select({ id: productVariants.productId })
      .from(productVariants)
      .where(inArray(productVariants.id, ids)),
  );
  const rows = await tx
    .select({ id: productVariants.id })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(
      and(
        inArray(productVariants.id, ids),
        isNull(productVariants.archivedAt),
        eq(products.kind, "accessory"),
        ne(products.status, "archived"),
      ),
    );
  return rows.map(({ id }) => id);
}

function notAccessory(fields: string[]): ProblemException {
  return new ProblemException(
    HttpStatus.UNPROCESSABLE_ENTITY,
    "addon_choice_not_accessory",
    undefined,
    fields,
  );
}
