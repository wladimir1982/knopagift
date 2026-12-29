// Accessories, add-on groups and stories in the admin API (#70, ADR-0017) against a real PostgreSQL.
import type { AdminProduct, AdminProductListResponse } from "@knopagift/contracts";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Transaction } from "../src/db/database.tokens";
import { products, productVariants } from "../src/db/schema";
import { CatalogApi, UNKNOWN_ID, uniqueName, variantId, variantPath } from "./support/catalog-api";

const PRICE = { amount: 100, currency: "PLN" };
const LABELS = { pl: "Test grupa", en: "Test group", uk: "Тестова група" };

let api: CatalogApi;

beforeAll(async () => {
  api = await CatalogApi.start();
});

afterAll(async () => {
  await api.stop();
});

/** An accessory without a category, still a draft. */
function accessoryDraft(overrides: object = {}): Promise<AdminProduct> {
  return api.completeDraft({ kind: "accessory", categoryId: null, ...overrides });
}

async function accessory(overrides: object = {}): Promise<AdminProduct> {
  return api.act(await accessoryDraft(overrides), "publish");
}

function addGroup(
  product: AdminProduct,
  variantIds: string[],
  extra: object = {},
): Promise<AdminProduct> {
  return api.send("post", `/products/${product.id}/addon-groups`, 201, {
    version: product.version,
    labels: LABELS,
    variantIds,
    ...extra,
  });
}

function groupOf(product: AdminProduct, index = 0) {
  const group = product.addonGroups[index];
  if (!group) throw new Error(`The product has no add-on group ${index}`);
  return group;
}

function groupPath(product: AdminProduct, index = 0): string {
  return `/products/${product.id}/addon-groups/${groupOf(product, index).id}`;
}

function read(product: AdminProduct): Promise<AdminProduct> {
  return api.send("get", `/products/${product.id}`, 200);
}

/** A published product that offers the first variant of the accessory. */
async function offering(accessoryProduct: AdminProduct): Promise<AdminProduct> {
  const draft = await addGroup(await api.completeDraft(), [variantId(accessoryProduct)]);
  return api.act(draft, "publish");
}

describe("accessories", () => {
  it("are created and changed like products, and published without a category", async () => {
    const draft = await accessoryDraft({
      variants: [
        { price: PRICE, labels: { pl: "Test szary" } },
        { price: PRICE, labels: { pl: "Test biały" } },
      ],
    });
    expect(draft).toMatchObject({
      kind: "accessory",
      status: "draft",
      categoryId: null,
      addonGroups: [],
    });
    await api.adjust(draft, 3);
    const published = await api.act(draft, "publish");
    expect(published).toMatchObject({ status: "published", variants: [{ stock: 3 }, {}] });
    const changed = await api.send<AdminProduct>("patch", `/products/${draft.id}`, 200, {
      version: published.version,
      availability: "made_to_order",
      leadTimeDays: 5,
      collectionIds: [],
    });
    expect(changed).toMatchObject({ status: "published", leadTimeDays: 5 });
  });

  it("are products by default, and the kind never changes", async () => {
    const product = await api.completeDraft();
    expect(product.kind).toBe("product");
    const changed = await api.send<AdminProduct>("patch", `/products/${product.id}`, 200, {
      version: 1,
      kind: "accessory",
    });
    expect(changed.kind).toBe("product");
  });

  it("are listed and filtered by kind", async () => {
    const name = uniqueName("Test kinds");
    const translations = { pl: { name } };
    const toy = await api.completeDraft({ translations });
    const bed = await accessoryDraft({ translations });
    const idsOf = async (filter: string) => {
      const path = `/products?search=${encodeURIComponent(name)}${filter}`;
      const list = await api.send<AdminProductListResponse>("get", path, 200);
      return list.items.map(({ id, kind }) => [id, kind]);
    };
    expect(await idsOf("")).toEqual([
      [bed.id, "accessory"],
      [toy.id, "product"],
    ]);
    expect(await idsOf("&kind=accessory")).toEqual([[bed.id, "accessory"]]);
    expect(await idsOf("&kind=product")).toEqual([[toy.id, "product"]]);
    await api.refuse("get", "/products?kind=other", 400, "validation_failed");
  });

  it("are in stock or made to order only", async () => {
    const draft = await accessoryDraft();
    for (const availability of ["on_request", "one_of_a_kind"]) {
      const created = await api.refuse(
        "post",
        "/products",
        422,
        "accessory_availability_not_allowed",
        { kind: "accessory", availability, translations: { pl: { name: "Test refused" } } },
      );
      expect(created.fields).toEqual(["availability"]);
      await api.refuse(
        "patch",
        `/products/${draft.id}`,
        422,
        "accessory_availability_not_allowed",
        { version: 1, availability },
      );
    }
  });

  it("belong to no collection", async () => {
    const collectionIds = [await api.collectionId()];
    const code = "accessory_collections_not_allowed";
    await api.refuse("post", "/products", 422, code, {
      kind: "accessory",
      availability: "in_stock",
      translations: { pl: { name: "Test refused" } },
      collectionIds,
    });
    const draft = await accessoryDraft();
    const problem = await api.refuse("patch", `/products/${draft.id}`, 422, code, {
      version: 1,
      collectionIds,
    });
    expect(problem.fields).toEqual(["collectionIds"]);
  });

  it("have no add-on groups", async () => {
    const draft = await accessoryDraft();
    await api.refuse(
      "post",
      `/products/${draft.id}/addon-groups`,
      422,
      "accessory_addon_groups_not_allowed",
      { version: 1 },
    );
  });
});

describe("add-on groups", () => {
  it("are added at the end, with their rules and choices", async () => {
    const bed = await accessory({
      translations: { pl: { name: "Test legowisko" } },
      variants: [{ price: PRICE, labels: { pl: "Test szare" } }, { price: PRICE }],
    });
    const first = await addGroup(await api.completeDraft(), [variantId(bed, 1), variantId(bed)], {
      maxChoices: 3,
      maxQuantity: 2,
      required: true,
    });
    expect(first.version).toBe(2);
    expect(first.addonGroups).toMatchObject([
      {
        labels: LABELS,
        maxChoices: 3,
        maxQuantity: 2,
        required: true,
        choices: [
          { variantId: variantId(bed, 1), variantLabels: {} },
          {
            variantId: variantId(bed),
            accessoryId: bed.id,
            accessoryNames: { pl: "Test legowisko" },
            variantLabels: { pl: "Test szare" },
            price: PRICE,
            offered: true,
          },
        ],
      },
    ]);
    const second = await api.send<AdminProduct>("post", `/products/${first.id}/addon-groups`, 201, {
      version: 2,
    });
    expect(second.addonGroups[0]).toEqual(first.addonGroups[0]);
    expect(second.addonGroups[1]).toMatchObject({
      labels: {},
      maxChoices: 1,
      maxQuantity: 1,
      required: false,
      choices: [],
    });
    expect(await read(second)).toEqual(second);
  });

  it("are changed field by field; a choice that stays keeps its id", async () => {
    const box = await accessory({
      variants: [{ price: PRICE }, { price: PRICE }, { price: PRICE }],
    });
    const [a, b, c] = [variantId(box, 0), variantId(box, 1), variantId(box, 2)];
    const product = await addGroup(await api.completeDraft(), [a, b], { maxChoices: 2 });
    const [choiceA, choiceB] = groupOf(product).choices;

    const relabelled = await api.send<AdminProduct>("patch", groupPath(product), 200, {
      version: 2,
      labels: { pl: "Test inna", en: null },
      maxQuantity: 4,
    });
    expect(groupOf(relabelled)).toEqual({
      ...groupOf(product),
      labels: { pl: "Test inna", uk: LABELS.uk },
      maxQuantity: 4,
    });

    const changed = await api.send<AdminProduct>("patch", groupPath(product), 200, {
      version: 3,
      variantIds: [c, b, a],
    });
    expect(groupOf(changed).choices.map((choice) => choice.variantId)).toEqual([c, b, a]);
    expect(groupOf(changed).choices.slice(1)).toEqual([choiceB, choiceA]);

    const emptied = await api.send<AdminProduct>("patch", groupPath(product), 200, {
      version: 4,
      variantIds: [],
    });
    expect(groupOf(emptied).choices).toEqual([]);
  });

  it("are reordered from a complete list and removed", async () => {
    let product = await api.completeDraft();
    for (let count = 0; count < 3; count += 1) product = await addGroup(product, []);
    const path = `/products/${product.id}/addon-groups`;
    const ids = product.addonGroups.map((group) => group.id).reverse();
    const reordered = await api.send<AdminProduct>("put", `${path}/order`, 200, {
      version: product.version,
      ids,
    });
    expect(reordered.addonGroups.map((group) => group.id)).toEqual(ids);
    const { version } = reordered;
    await api.refuse("put", `${path}/order`, 409, "order_outdated", { version, ids: ids.slice(1) });
    const left = await api.send<AdminProduct>(
      "delete",
      `${path}/${ids[0]}?version=${version}`,
      200,
    );
    expect(left.addonGroups.map((group) => group.id)).toEqual(ids.slice(1));
  });

  it("refuse a stale version, an archived product and a group of another product", async () => {
    const product = await addGroup(await api.completeDraft(), []);
    const other = await addGroup(await api.completeDraft(), []);
    const path = `/products/${product.id}/addon-groups`;
    const id = groupOf(product).id;
    const stale = { version: 1 };
    await api.refuse("post", path, 409, "stale_version", stale);
    await api.refuse("patch", `${path}/${id}`, 409, "stale_version", stale);
    await api.refuse("put", `${path}/order`, 409, "stale_version", { version: 1, ids: [id] });
    await api.refuse("delete", `${path}/${id}?version=1`, 409, "stale_version");
    for (const unknown of [UNKNOWN_ID, groupOf(other).id]) {
      await api.refuse("patch", `${path}/${unknown}`, 404, "not_found", { version: 2 });
      await api.refuse("delete", `${path}/${unknown}?version=2`, 404, "not_found");
    }
    const archived = await api.act(product, "archive");
    await api.refuse("post", path, 409, "product_archived", { version: archived.version });
  });

  it("offer only live accessory variants, each once", async () => {
    const box = await accessoryDraft();
    const toy = await api.completeDraft();
    const archived = await api.act(await accessoryDraft(), "archive");
    const product = await addGroup(await api.completeDraft(), []);
    const problem = await api.refuse(
      "patch",
      groupPath(product),
      422,
      "addon_choice_not_accessory",
      {
        version: 2,
        variantIds: [variantId(toy), variantId(box), UNKNOWN_ID, variantId(archived)],
      },
    );
    expect(problem.fields).toEqual(["variantIds.0", "variantIds.2", "variantIds.3"]);
    const duplicate = await api.refuse("patch", groupPath(product), 422, "addon_choice_duplicate", {
      version: 2,
      variantIds: [variantId(box), variantId(box)],
    });
    expect(duplicate.fields).toEqual(["variantIds.1"]);
    expect(await read(product)).toEqual(product);
  });
});

describe("publishing a product with add-on groups", () => {
  it("needs a label in every locale and a choice of a published accessory", async () => {
    const bed = await accessoryDraft();
    const draft = await addGroup(await api.completeDraft(), [variantId(bed)], {
      labels: { pl: "Test" },
    });
    const { id, choices } = groupOf(draft);
    expect(choices[0]?.offered).toBe(false);
    const publish = `/products/${draft.id}/publish`;
    const problem = await api.refuse("post", publish, 422, "product_not_publishable", {
      version: 2,
    });
    expect(problem.fields).toEqual([
      `addonGroups.${id}.labels.en`,
      `addonGroups.${id}.labels.uk`,
      `addonGroups.${id}.choices`,
    ]);

    await api.act(bed, "publish");
    const complete = await api.send<AdminProduct>("patch", groupPath(draft), 200, {
      version: 2,
      labels: LABELS,
    });
    // Out of stock is fine: the choice is shown as unavailable.
    expect(groupOf(complete).choices[0]).toMatchObject({ offered: true });
    expect((await api.act(complete, "publish")).status).toBe("published");
  });

  it("keeps published and hidden products from being edited into a gap", async () => {
    const bed = await accessory();
    const unpublished = await accessoryDraft();
    const published = await offering(bed);
    const hidden = await api.act(await offering(bed), "hide");
    for (const product of [published, hidden]) {
      const { version } = product;
      const { id } = groupOf(product);
      const refuse = async (body: object) => {
        const problem = await api.refuse(
          "patch",
          groupPath(product),
          422,
          "product_not_publishable",
          { version, ...body },
        );
        return problem.fields;
      };
      expect(await refuse({ labels: { en: null } })).toEqual([`addonGroups.${id}.labels.en`]);
      expect(await refuse({ variantIds: [] })).toEqual([`addonGroups.${id}.choices`]);
      expect(await refuse({ variantIds: [variantId(unpublished)] })).toEqual([
        `addonGroups.${id}.choices`,
      ]);
      await api.refuse(
        "post",
        `/products/${product.id}/addon-groups`,
        422,
        "product_not_publishable",
        { version, labels: LABELS },
      );
      expect(await read(product)).toEqual(product);
    }
  });
});

describe("archiving what a published product offers", () => {
  it("hides the choices of an archived accessory; other edits go on", async () => {
    const bed = await accessory();
    const glasses = await accessory();
    const product = await addGroup(await offering(bed), [variantId(glasses)]);
    await api.act(bed, "archive");
    const after = await read(product);
    expect(after.status).toBe("published");
    expect(after.addonGroups.map((group) => group.choices[0]?.offered)).toEqual([false, true]);

    const repriced = await api.send<AdminProduct>("patch", variantPath(after), 200, {
      version: after.version,
      price: { amount: 200, currency: "PLN" },
    });
    const renamed = await api.send<AdminProduct>("patch", `/products/${after.id}`, 200, {
      version: repriced.version,
      translations: { pl: { name: "Test renamed" } },
    });
    const otherGroup = await api.send<AdminProduct>("patch", groupPath(renamed, 1), 200, {
      version: renamed.version,
      maxQuantity: 2,
    });
    // Editing the emptied group and publishing again do check it.
    await api.refuse("patch", groupPath(otherGroup), 422, "product_not_publishable", {
      version: otherGroup.version,
      maxQuantity: 2,
    });
    const hidden = await api.act(otherGroup, "hide");
    await api.refuse("post", `/products/${hidden.id}/publish`, 422, "product_not_publishable", {
      version: hidden.version,
    });
    const restored = await api.act(await api.act(hidden, "archive"), "restore");
    expect(restored.status).toBe("hidden");
    const without = await api.send<AdminProduct>(
      "delete",
      `${groupPath(restored)}?version=${restored.version}`,
      200,
    );
    expect((await api.act(without, "publish")).status).toBe("published");
  });

  it("hides the choice of an archived variant, which can stay in the list or be removed", async () => {
    const bed = await accessory({ variants: [{ price: PRICE }, { price: PRICE }] });
    await api.adjust(bed, 1);
    const variantIds = [variantId(bed), variantId(bed, 1)];
    const product = await api.act(await addGroup(await api.completeDraft(), variantIds), "publish");
    await api.send("delete", `${variantPath(bed)}?version=${bed.version}`, 200);
    const after = await read(product);
    expect(after.status).toBe("published");
    expect(groupOf(after).choices.map((choice) => choice.offered)).toEqual([false, true]);

    const reversed = await api.send<AdminProduct>("patch", groupPath(after), 200, {
      version: after.version,
      variantIds: [...variantIds].reverse(),
    });
    expect(groupOf(reversed).choices.map((choice) => choice.offered)).toEqual([true, false]);
    const removed = await api.send<AdminProduct>("patch", groupPath(after), 200, {
      version: reversed.version,
      variantIds: variantIds.slice(1),
    });
    await api.refuse("patch", groupPath(after), 422, "addon_choice_not_accessory", {
      version: removed.version,
      variantIds,
    });
  });
});

describe("deleting what a product offers", () => {
  it("is refused until the choice is removed", async () => {
    const bed = await accessoryDraft({ variants: [{ price: PRICE }, { price: PRICE }] });
    const product = await addGroup(await api.completeDraft(), [variantId(bed)]);
    const variant = `${variantPath(bed)}?version=1`;
    await api.refuse("delete", variant, 409, "accessory_in_use");
    await api.refuse("delete", `/products/${bed.id}`, 409, "accessory_in_use");
    await api.send("patch", groupPath(product), 200, { version: 2, variantIds: [] });
    await api.send("delete", variant, 200);
    await api.send("delete", `/products/${bed.id}`, 204);
  });

  it("deletes a draft product with its groups and leaves the accessory", async () => {
    const bed = await accessory();
    const product = await addGroup(await api.completeDraft(), [variantId(bed)]);
    await api.send("delete", `/products/${product.id}`, 204);
    expect(await read(bed)).toEqual(bed);
  });
});

describe("cache tags", () => {
  it("of an accessory are the published products that offer it", async () => {
    const bed = await accessory({ variants: [{ price: PRICE }, { price: PRICE }] });
    const first = await offering(bed);
    const second = await offering(bed);
    await addGroup(await api.completeDraft(), [variantId(bed)]); // A draft has no page.
    await api.published(); // Does not offer it.
    const tags = [first, second].map(({ id }) => `product:${id}`).sort();
    const path = `/products/${bed.id}`;
    const version = async () => (await read(bed)).version;

    expect(await api.tagsOf(() => api.adjust(bed, 1))).toEqual(tags);
    const rename = { version: await version(), translations: { pl: { name: "Test new name" } } };
    expect(await api.tagsOf(() => api.send("patch", path, 200, rename))).toEqual(tags);
    const reprice = { version: await version(), price: { amount: 300, currency: "PLN" } };
    expect(await api.tagsOf(() => api.send("patch", variantPath(bed), 200, reprice))).toEqual(tags);
    const remove = `${variantPath(bed)}?version=${await version()}`;
    expect(await api.tagsOf(() => api.send("delete", remove, 200))).toEqual(tags);
    const archive = { version: await version() };
    expect(await api.tagsOf(() => api.send("post", `${path}/archive`, 200, archive))).toEqual(tags);
  });

  it("are empty for an accessory customers do not see", async () => {
    const bed = await accessoryDraft();
    await addGroup(await api.completeDraft(), [variantId(bed)]);
    expect(await api.tagsOf(() => api.adjust(bed, 1))).toEqual([]);
  });

  it("of a group edit are the product's", async () => {
    const product = await offering(await accessory());
    const rules = { version: product.version, maxQuantity: 2 };
    const tags = await api.tagsOf(() => api.send("patch", groupPath(product), 200, rules));
    expect(tags).toContain(`product:${product.id}`);
  });

  it("follow an accessory on and off the storefront", async () => {
    const bed = await accessoryDraft();
    const glasses = await accessory();
    const product = await api.act(
      await addGroup(await api.completeDraft(), [variantId(bed), variantId(glasses)]),
      "publish",
    );
    const tags = [`product:${product.id}`];
    let current = bed;
    for (const action of ["publish", "hide"] as const) {
      const change = async () => {
        current = await api.act(current, action);
      };
      expect(await api.tagsOf(change)).toEqual(tags);
    }
  });
});

describe("a change of an accessory at the same time", () => {
  /** Runs `request` while `change` holds the accessory; it must wait for that change to commit. */
  async function during<T>(
    accessoryId: string,
    change: (tx: Transaction) => Promise<unknown>,
    request: () => Promise<T>,
  ): Promise<T> {
    let running: Promise<T> | undefined;
    await api.db.transaction(async (tx) => {
      // What every change of an accessory does first (`lockProduct`).
      await tx.select().from(products).where(eq(products.id, accessoryId)).for("update");
      await change(tx);
      running = request();
      running.catch(() => undefined); // Awaited below, after the commit.
      await vi.waitFor(
        async () => {
          const waiting = sql`datname = current_database() AND wait_event_type = 'Lock'`;
          expect(await api.db.$count(sql`pg_stat_activity`, waiting)).toBe(1);
        },
        { timeout: 5_000 },
      );
    });
    if (!running) throw new Error("The request did not start");
    return running;
  }

  it("is seen by a new choice: an archived variant is refused", async () => {
    const bed = await accessory({ variants: [{ price: PRICE }, { price: PRICE }] });
    const product = await addGroup(await api.completeDraft(), []);
    await during(
      bed.id,
      (tx) =>
        tx
          .update(productVariants)
          .set({ archivedAt: new Date() })
          .where(eq(productVariants.id, variantId(bed))),
      () =>
        api.refuse("patch", groupPath(product), 422, "addon_choice_not_accessory", {
          version: product.version,
          variantIds: [variantId(bed)],
        }),
    );
  });

  it("is seen by publishing: an archived accessory is no live choice", async () => {
    const bed = await accessory();
    const draft = await addGroup(await api.completeDraft(), [variantId(bed)]);
    await during(
      bed.id,
      (tx) =>
        tx
          .update(products)
          .set({ status: "archived", archivedAt: new Date() })
          .where(eq(products.id, bed.id)),
      () =>
        api.refuse("post", `/products/${draft.id}/publish`, 422, "product_not_publishable", {
          version: draft.version,
        }),
    );
  });
});

describe("descriptions and stories", () => {
  it("are saved as Markdown per locale; what is left out does not change", async () => {
    const name = uniqueName("Test story");
    const draft = await api.completeDraft({
      translations: {
        pl: { name, description: "Test **opis**\n\n- a\n- b\n", story: "*Test* historia" },
        en: { name },
      },
    });
    expect(draft.translations).toMatchObject({
      pl: { description: "Test **opis**\n\n- a\n- b", story: "*Test* historia" },
      en: { description: null, story: null },
    });
    const path = `/products/${draft.id}`;
    const changed = await api.send<AdminProduct>("patch", path, 200, {
      version: 1,
      translations: { pl: { name, description: "" }, en: { name, story: "Test" } },
    });
    expect(changed.translations).toMatchObject({
      pl: { description: null, story: "*Test* historia" },
      en: { story: "Test" },
    });
    for (const story of ["", null]) {
      const { version } = await read(draft);
      const cleared = await api.send<AdminProduct>("patch", path, 200, {
        version,
        translations: { en: { name, story } },
      });
      expect(cleared.translations.en?.story).toBeNull();
    }
  });

  it("refuse everything outside the subset", async () => {
    const draft = await api.completeDraft();
    for (const text of ["<b>Test</b>", "# Test", "[Test](https://example.com)", "![Test](a.jpg)"]) {
      for (const field of ["description", "story"]) {
        await api.refuse("patch", `/products/${draft.id}`, 400, "validation_failed", {
          version: 1,
          translations: { pl: { name: "Test", [field]: text } },
        });
      }
    }
  });

  it("fit one request at full length in every locale", async () => {
    const text = "Ї".repeat(10_000);
    const translation = { name: uniqueName("Test long"), description: text, story: text };
    const draft = await api.completeDraft({
      translations: { pl: translation, en: translation, uk: translation },
    });
    expect(draft.translations.uk?.story).toBe(text);
  });
});
