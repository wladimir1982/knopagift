// Categories and collections in the admin API (#54) against a real PostgreSQL 18.
import type {
  AdminCategory,
  AdminCategoryListResponse,
  AdminCollection,
  AdminCollectionListResponse,
} from "@knopagift/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CatalogApi, UNKNOWN_ID, uniqueName } from "./support/catalog-api";

let api: CatalogApi;

beforeAll(async () => {
  api = await CatalogApi.start();
});

afterAll(async () => {
  await api.stop();
});

async function childrenOf(parentId: string | null): Promise<string[]> {
  const { items } = await api.send<AdminCategoryListResponse>("get", "/categories", 200);
  return items.filter((item) => item.parentId === parentId).map((item) => item.id);
}

describe("translations", () => {
  it("make a slug from the name in every locale, and keep a typed one", async () => {
    const category = await api.send<AdminCategory>("post", "/categories", 201, {
      translations: {
        pl: { name: "Żółte zabawki" },
        uk: { name: "В'язані іграшки", description: "" },
        en: { name: "Toys", slug: "handmade-toys", seoTitle: "Test title" },
      },
    });
    expect(category.translations).toEqual({
      pl: text({ name: "Żółte zabawki", slug: "zolte-zabawki" }),
      uk: text({ name: "В'язані іграшки", slug: "viazani-ihrashky" }),
      en: text({ name: "Toys", slug: "handmade-toys", seoTitle: "Test title" }),
    });
    expect(category.version).toBe(1);
  });

  it("number a generated slug that is taken, and refuse a typed one", async () => {
    const translations = { pl: { name: "Test duplicate" } };
    const slugs: (string | undefined)[] = [];
    for (let i = 0; i < 3; i += 1) {
      const category = await api.send<AdminCategory>("post", "/categories", 201, { translations });
      slugs.push(category.translations.pl?.slug);
    }
    expect(slugs).toEqual(["test-duplicate", "test-duplicate-2", "test-duplicate-3"]);

    const problem = await api.refuse("post", "/categories", 409, "slug_taken", {
      translations: { pl: { name: "Other", slug: "test-duplicate" } },
    });
    expect(problem.fields).toEqual(["translations.pl.slug"]);
    // The same slug is free in another locale and for another kind of entity.
    await api.send("post", "/collections", 201, { translations });
  });

  it("change one locale at a time and keep the slug when only the name changes", async () => {
    const created = await api.send<AdminCategory>("post", "/categories", 201, {
      translations: { pl: { name: "Test first name" }, en: { name: "Test english" } },
    });
    const updated = await api.send<AdminCategory>("patch", `/categories/${created.id}`, 200, {
      version: created.version,
      translations: { pl: { name: "Test second name" }, en: null },
    });
    expect(updated.translations).toEqual({
      pl: text({ name: "Test second name", slug: "test-first-name" }),
    });
  });

  it("keep the texts that are left out and clear the empty ones", async () => {
    const texts = { description: "Test text", seoTitle: "Test title", seoDescription: "Test seo" };
    const created = await api.send<AdminCategory>("post", "/categories", 201, {
      translations: { pl: { name: "Test texts", ...texts } },
    });
    const updated = await api.send<AdminCategory>("patch", `/categories/${created.id}`, 200, {
      version: 1,
      translations: { pl: { name: "Test new texts", seoTitle: null, seoDescription: "" } },
    });
    expect(updated.translations.pl).toEqual({
      name: "Test new texts",
      slug: "test-texts",
      description: "Test text",
      seoTitle: null,
      seoDescription: null,
    });
  });

  it("refuse a category without Polish and a slug that is not Latin", async () => {
    await api.refuse("post", "/categories", 400, "validation_failed", {
      translations: { uk: { name: "Тест" } },
    });
    await api.refuse("post", "/categories", 400, "validation_failed", {
      translations: { pl: { name: "Test", slug: "тест" } },
    });
  });
});

function text(values: { name: string; slug: string; seoTitle?: string }) {
  return { description: null, seoTitle: null, seoDescription: null, ...values };
}

describe("categories", () => {
  it("answer 404 when there is none", async () => {
    await api.refuse("get", `/categories/${UNKNOWN_ID}`, 404, "not_found");
    await api.refuse("patch", `/categories/${UNKNOWN_ID}`, 404, "not_found", { version: 1 });
    await api.refuse("delete", `/categories/${UNKNOWN_ID}`, 404, "not_found");
  });

  it("refuse an update based on an old version, and change nothing", async () => {
    const id = await api.categoryId();
    const path = `/categories/${id}`;
    const phone = { version: 1, translations: { pl: { name: "Test from the phone" } } };
    const laptop = { version: 1, translations: { pl: { name: "Test from the laptop" } } };
    await api.send("patch", path, 200, phone);
    await api.refuse("patch", path, 409, "stale_version", laptop);
    const category = await api.send<AdminCategory>("get", path, 200);
    expect(category.translations.pl?.name).toBe("Test from the phone");
    expect(category.version).toBe(2);
  });

  it("let only one of two simultaneous updates win", async () => {
    const path = `/categories/${await api.categoryId()}`;
    const attempts = await Promise.allSettled(
      ["A", "B", "C"].map((name) =>
        api.send("patch", path, 200, { version: 1, translations: { pl: { name } } }),
      ),
    );
    expect(attempts.filter((attempt) => attempt.status === "fulfilled")).toHaveLength(1);
    expect((await api.send<AdminCategory>("get", path, 200)).version).toBe(2);
  });

  it("have at most two levels", async () => {
    const top = await api.categoryId();
    const child = await api.categoryId(top);
    const translations = { pl: { name: "Test third level" } };
    const refused = [child, UNKNOWN_ID];
    for (const parentId of refused) {
      const problem = await api.refuse("post", "/categories", 422, "category_parent_invalid", {
        parentId,
        translations,
      });
      expect(problem.fields).toEqual(["parentId"]);
    }
    const other = await api.categoryId();
    // A category with subcategories cannot move down, and none can be its own parent.
    for (const parentId of [other, top]) {
      await api.refuse("patch", `/categories/${top}`, 422, "category_parent_invalid", {
        version: 1,
        parentId,
      });
    }
    const moved = await api.send<AdminCategory>("patch", `/categories/${child}`, 200, {
      version: 1,
      parentId: null,
    });
    expect(moved.parentId).toBeNull();
  });

  it("never reach a third level when two moves happen at once", async () => {
    const [a, b] = [await api.categoryId(), await api.categoryId()];
    await Promise.allSettled([
      api.send("patch", `/categories/${a}`, 200, { version: 1, parentId: b }),
      api.send("patch", `/categories/${b}`, 200, { version: 1, parentId: a }),
    ]);
    const { items } = await api.send<AdminCategoryListResponse>("get", "/categories", 200);
    const nested = items.filter((item) => [a, b].includes(item.id) && item.parentId !== null);
    expect(nested).toHaveLength(1);
  });

  it("are reordered among siblings, from a complete list only", async () => {
    const parentId = await api.categoryId();
    const ids = [
      await api.categoryId(parentId),
      await api.categoryId(parentId),
      await api.categoryId(parentId),
    ];
    expect(await childrenOf(parentId)).toEqual(ids);

    const reversed = [...ids].reverse();
    await api.send("put", "/categories/order", 204, { parentId, ids: reversed });
    expect(await childrenOf(parentId)).toEqual(reversed);

    const [first = "", second = ""] = ids;
    for (const outdated of [
      [first, second],
      [first, second, second],
      [...ids, UNKNOWN_ID],
    ]) {
      await api.refuse("put", "/categories/order", 409, "order_outdated", {
        parentId,
        ids: outdated,
      });
    }
    expect(await childrenOf(parentId)).toEqual(reversed);
  });

  it("are deleted only when unused, after a recent passkey confirmation", async () => {
    const parent = await api.categoryId();
    const child = await api.categoryId(parent);
    await api.refuse("delete", `/categories/${parent}`, 409, "category_in_use");
    await api.withoutStepUp(() =>
      api.refuse("delete", `/categories/${child}`, 403, "step_up_required"),
    );
    await api.send("delete", `/categories/${child}`, 204);
    await api.send("delete", `/categories/${parent}`, 204);

    const product = await api.completeDraft();
    await api.refuse("delete", `/categories/${product.categoryId}`, 409, "category_in_use");
  });

  it("emit the old and the new slug, the parent and the home page", async () => {
    const parent = await api.send<AdminCategory>("post", "/categories", 201, {
      translations: { pl: { name: "Tag parent" } },
    });
    let child: AdminCategory | undefined;
    const translations = { pl: { name: "Tag child" }, en: { name: "Tag child en" } };
    const created = await api.tagsOf(async () => {
      child = await api.send("post", "/categories", 201, { parentId: parent.id, translations });
    });
    const childTags = ["category:tag-child", "category:tag-child-en"];
    expect(created).toEqual([...childTags, "category:tag-parent", "home"]);

    const path = `/categories/${child?.id}`;
    const renamed = await api.tagsOf(() =>
      api.send("patch", path, 200, {
        version: 1,
        parentId: null,
        translations: { pl: { name: "Tag child", slug: "tag-renamed" } },
      }),
    );
    expect(renamed).toEqual([...childTags, "category:tag-parent", "category:tag-renamed", "home"]);

    expect(
      await api.tagsOf(() => api.refuse("patch", path, 409, "stale_version", { version: 1 })),
    ).toEqual([]);
    const top = await childrenOf(null);
    const moved = [child?.id ?? "", ...top.filter((id) => id !== child?.id)];
    const reordered = await api.tagsOf(() =>
      api.send("put", "/categories/order", 204, { parentId: null, ids: moved }),
    );
    expect(reordered).toEqual(expect.arrayContaining(["category:tag-renamed", "home"]));
    expect(await api.tagsOf(() => api.send("delete", path, 204))).toEqual([
      "category:tag-child-en",
      "category:tag-renamed",
      "home",
    ]);
  });
});

describe("collections", () => {
  it("are created, read, changed and refused when stale", async () => {
    const created = await api.send<AdminCollection>("post", "/collections", 201, {
      season: "test-season",
      activeFrom: "2026-11-01T00:00:00Z",
      translations: { pl: { name: uniqueName("Test collection") } },
    });
    expect(created).toMatchObject({
      season: "test-season",
      activeFrom: "2026-11-01T00:00:00.000Z",
      activeTo: null,
      version: 1,
    });
    const path = `/collections/${created.id}`;
    const updated = await api.send<AdminCollection>("patch", path, 200, {
      version: 1,
      season: "",
      activeTo: "2026-12-31T00:00:00Z",
    });
    expect(updated).toMatchObject({
      season: null,
      activeFrom: "2026-11-01T00:00:00.000Z",
      activeTo: "2026-12-31T00:00:00.000Z",
      version: 2,
    });
    expect(await api.send("get", path, 200)).toEqual(updated);
    await api.refuse("patch", path, 409, "stale_version", { version: 1, season: "other" });

    // Only one end is sent: it is checked against the stored other one.
    const problem = await api.refuse("patch", path, 400, "validation_failed", {
      version: 2,
      activeTo: "2026-10-01T00:00:00Z",
    });
    expect(problem.fields).toEqual(["activeTo"]);
  });

  it("are reordered from a complete list only", async () => {
    await api.collectionId();
    await api.collectionId();
    const list = async () => {
      const { items } = await api.send<AdminCollectionListResponse>("get", "/collections", 200);
      return items.map((item) => item.id);
    };
    const reversed = (await list()).reverse();
    await api.send("put", "/collections/order", 204, { ids: reversed });
    expect(await list()).toEqual(reversed);
    await api.refuse("put", "/collections/order", 409, "order_outdated", {
      ids: reversed.slice(1),
    });
  });

  it("are deleted only without products, after a recent passkey confirmation", async () => {
    const id = await api.collectionId();
    const product = await api.completeDraft({ collectionIds: [id] });
    await api.refuse("delete", `/collections/${id}`, 409, "collection_in_use");
    await api.send("patch", `/products/${product.id}`, 200, { version: 1, collectionIds: [] });
    await api.withoutStepUp(() =>
      api.refuse("delete", `/collections/${id}`, 403, "step_up_required"),
    );
    await api.send("delete", `/collections/${id}`, 204);
    await api.refuse("get", `/collections/${id}`, 404, "not_found");
  });

  it("emit their slugs and the home page", async () => {
    let created: AdminCollection | undefined;
    const translations = { pl: { name: "Tag collection" } };
    const tags = ["collection:tag-collection", "home"];
    expect(
      await api.tagsOf(async () => {
        created = await api.send("post", "/collections", 201, { translations });
      }),
    ).toEqual(tags);
    const path = `/collections/${created?.id}`;
    const renamed = { pl: { name: "Tag collection", slug: "tag-collection-new" } };
    expect(
      await api.tagsOf(() => api.send("patch", path, 200, { version: 1, translations: renamed })),
    ).toEqual(["collection:tag-collection", "collection:tag-collection-new", "home"]);
    await api.send("patch", path, 200, {
      version: 2,
      translations: { pl: { name: "Tag collection", slug: "tag-collection" } },
    });

    const { items } = await api.send<AdminCollectionListResponse>("get", "/collections", 200);
    const others = items.map((item) => item.id).filter((id) => id !== created?.id);
    const ids = [created?.id, ...others];
    expect(await api.tagsOf(() => api.send("put", "/collections/order", 204, { ids }))).toEqual(
      expect.arrayContaining(tags),
    );
    expect(await api.tagsOf(() => api.send("delete", path, 204))).toEqual(tags);
  });
});
