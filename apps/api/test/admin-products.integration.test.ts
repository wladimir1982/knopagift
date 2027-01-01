// Products in the admin API (#54) against a real PostgreSQL 18.
import type { AdminProduct, AdminProductListResponse } from "@knopagift/contracts";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { productMedia, productMediaFiles, productVariants, stockMovements } from "../src/db/schema";
import { MEDIA_STORAGE, type MediaStorage } from "../src/media-storage/media-storage";
import { CatalogApi, UNKNOWN_ID, uniqueName, variantId, variantPath } from "./support/catalog-api";

let api: CatalogApi;

beforeAll(async () => {
  api = await CatalogApi.start();
});

afterAll(async () => {
  await api.stop();
});

function update(product: AdminProduct, body: object): Promise<AdminProduct> {
  return api.send("patch", `/products/${product.id}`, 200, { version: product.version, ...body });
}

async function movementsOf(id: string) {
  return api.db
    .select()
    .from(stockMovements)
    .where(eq(stockMovements.variantId, id))
    .orderBy(stockMovements.createdAt, stockMovements.id);
}

describe("creating", () => {
  it("makes a draft with one default variant from a name alone", async () => {
    const product = await api.send<AdminProduct>("post", "/products", 201, {
      availability: "in_stock",
      translations: { uk: { name: "Тестовий товар" } },
    });
    expect(product).toMatchObject({
      status: "draft",
      categoryId: null,
      collectionIds: [],
      leadTimeDays: null,
      version: 1,
      translations: { uk: { slug: "testovyi-tovar" } },
      variants: [{ sku: null, price: null, stock: 0, labels: {} }],
    });
    expect(await api.send("get", `/products/${product.id}`, 200)).toEqual(product);
  });

  it("keeps variants in order and gives them no stock when it is not tracked", async () => {
    const product = await api.completeDraft({
      availability: "made_to_order",
      leadTimeDays: 7,
      variants: [
        { sku: "TEST-A", price: { amount: 100, currency: "EUR" }, labels: { pl: "Test A" } },
        { labels: { pl: "Test B" } },
      ],
    });
    expect(product.leadTimeDays).toBe(7);
    expect(product.variants).toMatchObject([
      {
        sku: "TEST-A",
        price: { amount: 100, currency: "EUR" },
        stock: null,
        labels: { pl: "Test A" },
      },
      { sku: null, price: null, stock: null, labels: { pl: "Test B" } },
    ]);
  });

  it("refuses unknown references and a taken SKU, and creates nothing", async () => {
    const translations = { pl: { name: "Test refused" } };
    const input = { availability: "in_stock", translations };
    const cases = [
      [422, "category_not_found", { categoryId: UNKNOWN_ID }, "categoryId"],
      [422, "collection_not_found", { collectionIds: [UNKNOWN_ID] }, "collectionIds"],
      [
        409,
        "sku_taken",
        { variants: [{ sku: "TEST-DUP" }, { sku: "TEST-DUP" }] },
        "variants.1.sku",
      ],
    ] as const;
    for (const [status, code, extra, field] of cases) {
      const problem = await api.refuse("post", "/products", status, code, { ...input, ...extra });
      expect(problem.fields).toEqual([field]);
    }
    const list = await api.send<AdminProductListResponse>(
      "get",
      "/products?search=Test%20refused",
      200,
    );
    expect(list.total).toBe(0);
  });

  it("numbers a generated slug that is taken, and refuses a typed one", async () => {
    const translations = { pl: { name: "Test same name" } };
    const first = await api.completeDraft({ translations });
    const second = await api.completeDraft({ translations });
    expect(first.translations.pl?.slug).toBe("test-same-name");
    expect(second.translations.pl?.slug).toBe("test-same-name-2");
    const problem = await api.refuse("patch", `/products/${second.id}`, 409, "slug_taken", {
      version: 1,
      translations: { pl: { name: "Test same name", slug: "test-same-name" } },
    });
    expect(problem.fields).toEqual(["translations.pl.slug"]);
  });

  it("does not accept a status, a stock or a price of zero", async () => {
    const product = await api.send<AdminProduct>("post", "/products", 201, {
      availability: "in_stock",
      status: "published",
      translations: { pl: { name: uniqueName("Test product") } },
      variants: [{ stock: 5 }],
    });
    expect(product.status).toBe("draft");
    expect(product.variants[0]?.stock).toBe(0);
    await api.refuse("post", "/products", 400, "validation_failed", {
      availability: "in_stock",
      translations: { pl: { name: "Test" } },
      variants: [{ price: { amount: 0, currency: "PLN" } }],
    });
  });
});

describe("updating", () => {
  it("changes only what is sent and raises the version", async () => {
    const collectionId = await api.collectionId();
    const product = await api.completeDraft();
    const updated = await update(product, {
      collectionIds: [collectionId, collectionId],
      translations: { en: { name: "Test english" } },
    });
    expect(updated).toMatchObject({
      version: 2,
      categoryId: product.categoryId,
      collectionIds: [collectionId],
      translations: { pl: product.translations.pl, en: { slug: "test-english" } },
      variants: product.variants,
    });
  });

  it("refuses a stale version, whatever part of the product changed since", async () => {
    const product = await api.completeDraft();
    await api.send("patch", variantPath(product), 200, { version: 1, sku: "TEST-STALE" });
    await api.refuse("patch", `/products/${product.id}`, 409, "stale_version", {
      version: 1,
      leadTimeDays: null,
    });
    await api.refuse("post", `/products/${product.id}/publish`, 409, "stale_version", {
      version: 1,
    });
  });

  it("is not made stale by a stock change", async () => {
    const product = await api.completeDraft();
    await api.adjust(product, 3);
    expect((await update(product, {})).variants[0]?.stock).toBe(3);
  });

  it("keeps at least one translation", async () => {
    const product = await api.completeDraft();
    const problem = await api.refuse("patch", `/products/${product.id}`, 400, "validation_failed", {
      version: 1,
      translations: { pl: null },
    });
    expect(problem.fields).toEqual(["translations"]);
  });

  it("writes stock off when the availability stops tracking it, and restarts at 0", async () => {
    const product = await api.completeDraft();
    await api.adjust(product, 4);
    const onRequest = await update(product, { availability: "on_request" });
    expect(onRequest.variants[0]?.stock).toBeNull();
    const movements = await movementsOf(variantId(product));
    expect(movements.map((movement) => movement.delta)).toEqual([4, -4]);
    expect(movements[1]).toMatchObject({
      reason: "availability_changed",
      note: null,
      createdBy: api.admin.adminId,
    });

    const inStock = await update(onRequest, { availability: "one_of_a_kind" });
    expect(inStock.variants[0]?.stock).toBe(0);
    expect(await movementsOf(variantId(product))).toHaveLength(2);
  });

  it("drops the lead time with made_to_order", async () => {
    const product = await api.completeDraft({ availability: "made_to_order", leadTimeDays: 5 });
    expect((await update(product, { availability: "on_request" })).leadTimeDays).toBeNull();
  });
});

describe("publishing", () => {
  it("lists everything that is missing", async () => {
    const draft = await api.send<AdminProduct>("post", "/products", 201, {
      availability: "made_to_order",
      translations: { uk: { name: "Тест без польської" } },
      variants: [{ price: { amount: 100, currency: "PLN" } }, {}],
    });
    const problem = await api.refuse(
      "post",
      `/products/${draft.id}/publish`,
      422,
      "product_not_publishable",
      { version: 1 },
    );
    expect(problem.fields).toEqual([
      "translations.pl.name",
      "translations.pl.slug",
      "categoryId",
      "leadTimeDays",
      `variants.${variantId(draft, 1)}.price`,
      "primaryImage",
    ]);
    expect(await api.send("get", `/products/${draft.id}`, 200)).toEqual(draft);
  });

  it("needs stock to be set when the availability tracks it", async () => {
    const draft = await api.completeDraft();
    const id = variantId(draft);
    // The API never leaves it unset, so the test breaks the rule in the database.
    await api.db.update(productVariants).set({ stock: null }).where(eq(productVariants.id, id));
    const problem = await api.refuse(
      "post",
      `/products/${draft.id}/publish`,
      422,
      "product_not_publishable",
      { version: 1 },
    );
    expect(problem.fields).toEqual([`variants.${id}.stock`]);
  });

  it("follows the lifecycle and refuses every other step", async () => {
    let product = await api.completeDraft();
    const refuse = (action: string) =>
      api.refuse("post", `/products/${product.id}/${action}`, 409, "product_status_conflict", {
        version: product.version,
      });
    await refuse("hide");
    await refuse("restore");
    product = await api.act(product, "publish");
    expect(product.status).toBe("published");
    await refuse("publish");
    product = await api.act(product, "hide");
    expect(product.status).toBe("hidden");
    product = await api.act(product, "publish");
    product = await api.act(product, "archive");
    expect(product.status).toBe("archived");
    expect(product.archivedAt).not.toBeNull();
    for (const action of ["publish", "hide", "archive"]) await refuse(action);
    product = await api.act(product, "restore");
    expect(product).toMatchObject({ status: "hidden", archivedAt: null });
  });

  it("restores an incomplete product as a draft", async () => {
    const draft = await api.completeDraft({ categoryId: null });
    const restored = await api.act(await api.act(draft, "archive"), "restore");
    expect(restored).toMatchObject({ status: "draft", archivedAt: null });
  });

  it("makes an archived product read-only", async () => {
    const product = await api.act(await api.published(), "archive");
    const { version } = product;
    const path = `/products/${product.id}`;
    await api.refuse("patch", path, 409, "product_archived", { version });
    await api.refuse("post", `${path}/variants`, 409, "product_archived", { version });
    await api.refuse("post", `${variantPath(product)}/stock-adjustments`, 409, "product_archived", {
      delta: 1,
      note: "Test",
    });
  });

  it.each(["published", "hidden"])("keeps a %s product complete", async (status) => {
    let product = await api.published();
    if (status === "hidden") product = await api.act(product, "hide");
    const path = `/products/${product.id}`;
    const { version } = product;
    const cases = [
      [{ categoryId: null }, ["categoryId"]],
      [{ availability: "made_to_order" }, ["leadTimeDays"]],
      [
        { translations: { pl: null, en: { name: uniqueName("Test english") } } },
        ["translations.pl.name", "translations.pl.slug"],
      ],
    ] as const;
    for (const [change, fields] of cases) {
      const problem = await api.refuse("patch", path, 422, "product_not_publishable", {
        version,
        ...change,
      });
      expect(problem.fields).toEqual(fields);
    }
    await api.refuse("post", `${path}/variants`, 422, "product_not_publishable", { version });
    await api.refuse("patch", variantPath(product), 422, "product_not_publishable", {
      version,
      price: null,
    });
    expect(await api.send("get", path, 200)).toEqual(product);
  });
});

describe("deleting", () => {
  it("deletes only drafts, after a recent passkey confirmation", async () => {
    const draft = await api.completeDraft();
    const path = `/products/${draft.id}`;
    await api.withoutStepUp(() => api.refuse("delete", path, 403, "step_up_required"));
    await api.send("delete", path, 204);
    await api.refuse("get", path, 404, "not_found");
    await api.refuse("delete", path, 404, "not_found");

    const published = await api.published();
    const hidden = await api.act(await api.published(), "hide");
    const archived = await api.act(await api.published(), "archive");
    for (const { id } of [published, hidden, archived]) {
      await api.refuse("delete", `/products/${id}`, 409, "product_status_conflict");
    }
  });

  it("keeps a draft with stock history, which can be archived instead", async () => {
    const draft = await api.completeDraft();
    await api.adjust(draft, 1);
    await api.refuse("delete", `/products/${draft.id}`, 409, "product_has_stock_history");
    expect((await api.act(draft, "archive")).status).toBe("archived");
  });
});

describe("listing", () => {
  const list = async (query: string): Promise<AdminProductListResponse> =>
    api.send("get", `/products?${query}`, 200);
  const idsOf = async (query: string) => (await list(query)).items.map((item) => item.id);

  it("filters by status, availability, category with subcategories, and collection", async () => {
    const parent = await api.categoryId();
    const child = await api.categoryId(parent);
    const collectionId = await api.collectionId();
    const inParent = await api.completeDraft({ categoryId: parent, collectionIds: [collectionId] });
    const inChild = await api.published({ categoryId: child, availability: "on_request" });

    // Most recently changed first.
    expect(await idsOf(`categoryId=${parent}`)).toEqual([inChild.id, inParent.id]);
    expect(await idsOf(`categoryId=${child}`)).toEqual([inChild.id]);
    expect(await idsOf(`collectionId=${collectionId}`)).toEqual([inParent.id]);
    expect(await idsOf(`categoryId=${parent}&status=published`)).toEqual([inChild.id]);
    expect(await idsOf(`categoryId=${parent}&availability=in_stock`)).toEqual([inParent.id]);
    expect(await idsOf(`categoryId=${parent}&status=hidden`)).toEqual([]);
  });

  it("leaves archived products out unless they are asked for", async () => {
    const categoryId = await api.categoryId();
    const live = await api.completeDraft({ categoryId });
    const archived = await api.act(await api.published({ categoryId }), "archive");

    expect(await list(`categoryId=${categoryId}`)).toMatchObject({
      items: [{ id: live.id }],
      total: 1,
    });
    expect(await idsOf(`categoryId=${categoryId}&status=archived`)).toEqual([archived.id]);
  });

  it("shows the smallest WebP of the primary image once it is ready", async () => {
    const categoryId = await api.categoryId();
    const { id: productId } = await api.completeDraft({ categoryId });
    const thumbnail = async () => (await list(`categoryId=${categoryId}`)).items[0]?.thumbnail;
    // The image of the fixture has no files.
    expect(await thumbnail()).toBeNull();

    const primary = eq(productMedia.productId, productId);
    const [media] = await api.db
      .update(productMedia)
      .set({ dominantColor: "#a1b2c3" })
      .where(primary)
      .returning({ mediaId: productMedia.id });
    if (!media) throw new Error("The product has no media");
    const file = (name: string, width: number) => ({
      ...media,
      key: `p/${media.mediaId}/${name}`,
      width,
      height: width,
    });
    await api.db.insert(productMediaFiles).values([
      { ...file("test-640.webp", 640), kind: "image", format: "webp" },
      { ...file("test-320.avif", 320), kind: "image", format: "avif" },
      { ...file("test-320.webp", 320), kind: "image", format: "webp" },
      { ...file("test-og.jpg", 100), kind: "og", format: "jpeg" },
    ]);
    // Another picture of the gallery is not the one lists show.
    await api.db
      .insert(productMedia)
      .values({ productId, type: "image", provenance: "photo", status: "processing" });
    expect(await thumbnail()).toEqual({
      url: api.app.get<MediaStorage>(MEDIA_STORAGE).publicUrl(`p/${media.mediaId}/test-320.webp`),
      width: 320,
      height: 320,
      dominantColor: "#a1b2c3",
    });

    await api.db.update(productMedia).set({ status: "processing" }).where(primary);
    expect(await thumbnail()).toBeNull();
  });

  it("returns pages with the total", async () => {
    const categoryId = await api.categoryId();
    const created: string[] = [];
    for (let i = 0; i < 3; i += 1) created.unshift((await api.completeDraft({ categoryId })).id);

    const first = await list(`categoryId=${categoryId}&limit=2`);
    expect(first).toMatchObject({ page: 1, limit: 2, total: 3 });
    expect(first.items.map((item) => item.id)).toEqual(created.slice(0, 2));
    const second = await list(`categoryId=${categoryId}&limit=2&page=2`);
    expect(second.items.map((item) => item.id)).toEqual(created.slice(2));
    expect(await list(`categoryId=${categoryId}&page=9`)).toMatchObject({ items: [], total: 3 });
    expect((await list("")).limit).toBe(24);
    await api.refuse("get", "/products?limit=101", 400, "validation_failed");
    await api.refuse("get", "/products?status=sold", 400, "validation_failed");
  });

  it("searches names in every locale, with and without diacritics", async () => {
    const product = await api.completeDraft({
      translations: {
        pl: { name: "Próbny żółw ŁĄKOWY" },
        // Stored composed, however it was typed.
        uk: { name: "Пробна їжачиха".normalize("NFD") },
        en: { name: "Sample 100%_turtle" },
      },
    });
    const found = ["żółw", "zolw", "ŻÓŁW", "lakowy", "łąkowy", "їжачиха", "ЇЖАЧ", "100%_t"];
    for (const search of [...found, "їжачиха".normalize("NFD")]) {
      expect(await idsOf(`search=${encodeURIComponent(search)}`), search).toEqual([product.id]);
    }
    for (const search of ["zolwik", "1%turtle", "100__turtle"]) {
      expect(await idsOf(`search=${encodeURIComponent(search)}`), search).toEqual([]);
    }
    const [item] = (await list("search=zolw")).items;
    expect(item?.names).toEqual({
      pl: "Próbny żółw ŁĄKOWY",
      uk: "Пробна їжачиха",
      en: "Sample 100%_turtle",
    });
  });
});

describe("cache tags", () => {
  it("are emitted only while the storefront shows the product", async () => {
    const named = (name: string) => ({ translations: { pl: { name } } });
    const { id: parentId } = await api.send<{ id: string }>(
      "post",
      "/categories",
      201,
      named("Tag toys"),
    );
    const { id: categoryId } = await api.send<{ id: string }>("post", "/categories", 201, {
      parentId,
      ...named("Tag dolls"),
    });
    const { id: otherId } = await api.send<{ id: string }>(
      "post",
      "/categories",
      201,
      named("Tag other"),
    );
    const { id: collectionId } = await api.send<{ id: string }>(
      "post",
      "/collections",
      201,
      named("Tag winter"),
    );

    let product = await api.completeDraft({ categoryId, collectionIds: [collectionId] });
    const tagsOf = (change: () => Promise<AdminProduct>) =>
      api.tagsOf(async () => {
        product = await change();
      });
    const own = `product:${product.id}`;
    const all = ["category:tag-dolls", "category:tag-toys", "collection:tag-winter", "home", own];

    expect(await tagsOf(() => update(product, { leadTimeDays: null }))).toEqual([]);
    expect(await tagsOf(() => api.act(product, "publish"))).toEqual(all);
    expect(await api.tagsOf(() => api.adjust(product, 2))).toEqual(all);
    // Both the pages it left and the ones it joined.
    expect(await tagsOf(() => update(product, { categoryId: otherId, collectionIds: [] }))).toEqual(
      [
        "category:tag-dolls",
        "category:tag-other",
        "category:tag-toys",
        "collection:tag-winter",
        "home",
        own,
      ],
    );
    const left = ["category:tag-other", "home", own];
    const price = { amount: 200, currency: "PLN" };
    expect(
      await tagsOf(() =>
        api.send("patch", variantPath(product), 200, { version: product.version, price }),
      ),
    ).toEqual(left);
    expect(await tagsOf(() => api.act(product, "hide"))).toEqual(left);
    expect(await tagsOf(() => api.act(product, "archive"))).toEqual([]);
    expect(await tagsOf(() => api.act(product, "restore"))).toEqual([]);
  });
});
