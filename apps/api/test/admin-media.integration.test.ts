// Media records and uploads (#73) through the running API, with files on the local disk.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cacheTags,
  type AdminMedia,
  type AdminProduct,
  type AdminProductMediaResponse,
  type CreateMediaUploadResponse,
  type MediaContentType,
  type PresignedUpload,
} from "@knopagift/contracts";
import { eq, sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DATABASE, type Database } from "../src/db/database.tokens";
import { productMedia, productMediaFiles, productMediaSources, products } from "../src/db/schema";
import { markMediaFailed } from "../src/media/media-failure";
import { loadPublicMedia } from "../src/media/media.repository";
import { MEDIA_STORAGE, type MediaStorage } from "../src/media-storage/media-storage";
import { CatalogApi, UNKNOWN_ID, variantId } from "./support/catalog-api";
import { addPrimaryImage } from "./support/catalog-fixtures";
import { SAMPLES, ftyp } from "./support/media-samples";
import { server } from "./support/test-app";

const JPEG = SAMPLES["image/jpeg"];

let directory: string;
let api: CatalogApi;
let storage: MediaStorage;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "knopagift-media-"));
  api = await CatalogApi.start({ MEDIA_LOCAL_DIR: directory });
  storage = api.app.get<MediaStorage>(MEDIA_STORAGE);
});

afterAll(async () => {
  await api.stop();
  await rm(directory, { recursive: true, force: true });
});

/** A draft without media. */
function draft(): Promise<AdminProduct> {
  return api.send("post", "/products", 201, {
    availability: "in_stock",
    translations: { pl: { name: "Test media" } },
  });
}

function uploadRequest(productId: string, extra: object = {}) {
  return {
    productId,
    type: "image",
    provenance: "photo",
    files: [{ contentType: "image/jpeg", size: JPEG.length }],
    ...extra,
  };
}

function createUpload(productId: string, extra: object = {}): Promise<CreateMediaUploadResponse> {
  return api.send("post", "/media/uploads", 201, uploadRequest(productId, extra));
}

/** What the browser does with an upload URL. */
async function put({ url, headers }: PresignedUpload, body: Buffer): Promise<void> {
  const { pathname, search } = new URL(url);
  const response = await request(server(api.app))
    .put(pathname + search)
    .set(headers)
    .send(body);
  expect(response.status, response.text).toBeLessThan(300);
}

async function putAll(uploads: PresignedUpload[], body: Buffer): Promise<void> {
  for (const upload of uploads) await put(upload, body);
}

function finalize(id: string): Promise<AdminMedia> {
  return api.send("post", `/media/${id}/finalize`, 200);
}

async function uploaded(productId: string, extra: object = {}): Promise<AdminMedia> {
  const { media, uploads } = await createUpload(productId, extra);
  await putAll(uploads, JPEG);
  return finalize(media.id);
}

function gallery(productId: string): Promise<AdminProductMediaResponse> {
  return api.send("get", `/products/${productId}/media`, 200);
}

const idsOf = (items: AdminMedia[]) => items.map(({ id }) => id);

function sourcesOf(mediaId: string) {
  return api.db
    .select()
    .from(productMediaSources)
    .where(eq(productMediaSources.mediaId, mediaId))
    .orderBy(productMediaSources.position);
}

async function jobsOf(mediaId: string): Promise<string[]> {
  const { rows } = await api.db.execute<{ name: string }>(
    sql`select name from pgboss.job where data->>'mediaId' = ${mediaId}`,
  );
  return rows.map(({ name }) => name);
}

async function age(mediaId: string, interval: string): Promise<void> {
  const createdAt = sql`now() - ${interval}::interval`;
  await api.db.update(productMedia).set({ createdAt }).where(eq(productMedia.id, mediaId));
}

describe("uploading", () => {
  it("creates a pending item, checks the file and queues the processing", async () => {
    const { id: productId } = await draft();
    const { media, uploads } = await createUpload(productId);
    expect(media).toMatchObject({ productId, status: "pending", type: "image", primary: false });
    const [source] = await sourcesOf(media.id);
    expect(uploads).toHaveLength(1);
    expect(uploads[0]?.url).toContain(`/incoming/${source?.id}`);
    const lifetime = Date.parse(uploads[0]?.expiresAt ?? "") - Date.now();
    expect(lifetime).toBeGreaterThan(14 * 60_000);
    expect(lifetime).toBeLessThanOrEqual(15 * 60_000);

    await putAll(uploads, JPEG);
    expect(await finalize(media.id)).toMatchObject({ id: media.id, status: "processing" });
    expect(await jobsOf(media.id)).toEqual(["media-image"]);

    const [checked] = await sourcesOf(media.id);
    expect(checked?.key).toMatch(new RegExp(`^masters/${media.id}/`));
    // A later upload to the same URL does not reach the checked copy.
    await putAll(uploads, Buffer.from("abcdef"));
    const copy = { bucket: "media-private" as const, key: checked?.key ?? "" };
    expect(await storage.readStart(copy, 100)).toEqual(JPEG);
  });

  it("can be finalized again after a lost answer, without a second job", async () => {
    const media = await uploaded((await draft()).id);
    expect(await finalize(media.id)).toEqual(media);
    expect(await jobsOf(media.id)).toHaveLength(1);
  });

  it("queues one job when it is finalized twice at the same time", async () => {
    const { media, uploads } = await createUpload((await draft()).id);
    await putAll(uploads, JPEG);
    await Promise.all([finalize(media.id), finalize(media.id)]);
    expect(await jobsOf(media.id)).toHaveLength(1);
    const [source] = await sourcesOf(media.id);
    expect(await storage.head({ bucket: "media-private", key: source?.key ?? "" })).toBeDefined();
  });

  it("requires a provenance", async () => {
    const { id } = await draft();
    const body = uploadRequest(id, { provenance: undefined });
    await api.refuse("post", "/media/uploads", 400, "validation_failed", body);
  });

  it("needs a product that exists and is not archived", async () => {
    await api.refuse("post", "/media/uploads", 404, "not_found", uploadRequest(UNKNOWN_ID));
    const archived = await api.act(await draft(), "archive");
    const body = uploadRequest(archived.id);
    await api.refuse("post", "/media/uploads", 409, "product_archived", body);
  });

  it.each([
    ["image", "image/heic", 10, "media_heic_not_supported"],
    ["image", "image/heif", 10, "media_heic_not_supported"],
    ["image", "image/gif", 10, "media_type_not_supported"],
    ["image", "video/mp4", 10, "media_type_not_supported"],
    ["video", "image/jpeg", 10, "media_type_not_supported"],
    ["image", "image/jpeg", 25 * 1024 * 1024 + 1, "media_too_large"],
    ["video", "video/mp4", 200 * 1024 * 1024 + 1, "media_too_large"],
  ])("refuses %s declared as %s of %i bytes", async (type, contentType, size, code) => {
    const { id } = await draft();
    const body = uploadRequest(id, { type, files: [{ contentType, size }] });
    const problem = await api.refuse("post", "/media/uploads", 422, code, body);
    expect(problem.fields).toEqual(["files.0"]);
  });

  it("goes by the content, not by the declared type", async () => {
    const { id } = await draft();
    const png = SAMPLES["image/png"];
    const files = [{ contentType: "image/jpeg", size: png.length }];
    const { media, uploads } = await createUpload(id, { files });
    await putAll(uploads, png);
    await finalize(media.id);
    expect((await sourcesOf(media.id))[0]?.contentType).toBe("image/png");
  });

  it.each([
    ["HEIC renamed to JPEG", ftyp("heic", "mif1"), "media_heic_not_supported"],
    ["text", Buffer.from("not an image"), "media_type_not_supported"],
    ["a video", SAMPLES["video/mp4"], "media_type_not_supported"],
  ])("refuses %s when finalizing, and keeps no copy", async (_name, body, code) => {
    const { id } = await draft();
    const files = [{ contentType: "image/jpeg", size: body.length }];
    const { media, uploads } = await createUpload(id, { files });
    await putAll(uploads, body);
    const path = `/media/${media.id}/finalize`;
    expect((await api.refuse("post", path, 422, code)).fields).toEqual(["files.0"]);
    expect(await jobsOf(media.id)).toEqual([]);
    expect((await sourcesOf(media.id))[0]?.key).toBeNull();
    expect((await gallery(id)).items[0]?.status).toBe("pending");
  });

  it("refuses a missing file and one of another size", async () => {
    const { media } = await createUpload((await draft()).id);
    const path = `/media/${media.id}/finalize`;
    await api.refuse("post", path, 409, "media_upload_missing");
    const [source] = await sourcesOf(media.id);
    // The local adapter refuses this upload itself; R2 may not.
    const incoming = { bucket: "media-private" as const, key: `incoming/${source?.id}` };
    await storage.put(incoming, Buffer.concat([JPEG, JPEG]), { contentType: "image/jpeg" });
    await api.refuse("post", path, 422, "media_upload_mismatch");
  });

  it("queues videos separately", async () => {
    const mp4 = SAMPLES["video/mp4"];
    const files = [{ contentType: "video/mp4", size: mp4.length }];
    const { media, uploads } = await createUpload((await draft()).id, { type: "video", files });
    await putAll(uploads, mp4);
    expect((await finalize(media.id)).status).toBe("processing");
    expect(await jobsOf(media.id)).toEqual(["media-video"]);
  });

  it("takes the frames of a 360° set in order, and names a wrong one", async () => {
    const { id } = await draft();
    const files = Array.from({ length: 9 }, () => ({
      contentType: "image/jpeg" satisfies MediaContentType,
      size: JPEG.length,
    }));
    const { media, uploads } = await createUpload(id, { type: "spin", files });
    expect(media.frames).toHaveLength(9);
    const sources = await sourcesOf(media.id);
    uploads.forEach(({ url }, index) => expect(url).toContain(sources[index]?.id));

    await putAll(uploads.slice(0, 8), JPEG);
    const path = `/media/${media.id}/finalize`;
    expect((await api.refuse("post", path, 409, "media_upload_missing")).fields).toEqual([
      "files.8",
    ]);
    await putAll(uploads.slice(8), JPEG);
    expect((await finalize(media.id)).status).toBe("processing");
    const keys = (await sourcesOf(media.id)).map(({ key }) => key);
    expect(new Set(keys).size).toBe(9);
    expect(keys).not.toContain(null);
  });
});

describe("finalizing while something else happens", () => {
  /** Runs `action` after the files were copied and before the result is saved. */
  async function whileCopying(action: () => Promise<unknown>, run: () => Promise<unknown>) {
    const copy = storage.copy.bind(storage);
    const copies: string[] = [];
    storage.copy = async (from, to) => {
      await copy(from, to);
      copies.push(to.key);
      await action();
    };
    try {
      await run();
    } finally {
      storage.copy = copy;
    }
    return copies;
  }

  it.each([
    ["deleted", 404, "not_found", (id: string) => api.send("delete", `/media/${id}`, 200)],
    ["abandoned", 409, "media_upload_expired", (id: string) => age(id, "61 minutes")],
  ])("refuses an item that was %s, and keeps no copy", async (_name, status, code, action) => {
    const { media, uploads } = await createUpload((await draft()).id);
    await putAll(uploads, JPEG);
    const copies = await whileCopying(
      () => action(media.id),
      () => api.refuse("post", `/media/${media.id}/finalize`, status, code),
    );
    expect(copies).toHaveLength(1);
    for (const key of copies) {
      expect(await storage.head({ bucket: "media-private", key })).toBeUndefined();
    }
  });

  it("keeps the files when only the answer to COMMIT was lost", async () => {
    const { media, uploads } = await createUpload((await draft()).id);
    await putAll(uploads, JPEG);
    const db = api.app.get<Database>(DATABASE);
    const transaction = db.transaction.bind(db);
    db.transaction = async (...args) => {
      await transaction(...args);
      throw new Error("Connection lost");
    };
    try {
      await api.refuse("post", `/media/${media.id}/finalize`, 500, "internal_error");
    } finally {
      db.transaction = transaction;
    }
    const [source] = await sourcesOf(media.id);
    const key = source?.key ?? "";
    expect(await storage.head({ bucket: "media-private", key })).toBeDefined();
    expect((await finalize(media.id)).status).toBe("processing");
  });

  it("handles a whole batch right after a start", async () => {
    const fresh = await CatalogApi.start({ MEDIA_LOCAL_DIR: directory });
    try {
      const product = await fresh.completeDraft();
      const freshStorage = fresh.app.get<MediaStorage>(MEDIA_STORAGE);
      const ids: string[] = [];
      for (let index = 0; index < 15; index += 1) {
        const { media } = await fresh.send<CreateMediaUploadResponse>(
          "post",
          "/media/uploads",
          201,
          uploadRequest(product.id),
        );
        ids.push(media.id);
      }
      const sources = await fresh.db.select().from(productMediaSources);
      for (const { id } of sources) {
        const incoming = { bucket: "media-private" as const, key: `incoming/${id}` };
        await freshStorage.put(incoming, JPEG, { contentType: "image/jpeg" });
      }
      await Promise.all(ids.map((id) => fresh.send("post", `/media/${id}/finalize`, 200)));
    } finally {
      await fresh.stop();
    }
  });
});

describe("limits per product", () => {
  it("hold for uploads started at the same time", async () => {
    const { id } = await draft();
    const files = Array.from({ length: 8 }, () => ({ contentType: "image/jpeg", size: 10 }));
    const results = await Promise.allSettled(
      [1, 2, 3].map(() => createUpload(id, { type: "spin", files })),
    );
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect((await gallery(id)).items).toHaveLength(1);
  });

  it.each([
    ["image", 20, "image/jpeg", 1],
    ["video", 3, "video/mp4", 1],
    ["spin", 1, "image/jpeg", 8],
  ])("of type %s: %i", async (type, limit, contentType, fileCount) => {
    const { id: productId } = await draft();
    const files = Array.from({ length: fileCount }, () => ({ contentType, size: 10 }));
    const values = Array.from({ length: limit }, (_, position) => ({
      productId,
      type: type as "image",
      provenance: "photo" as const,
      status: "processing" as const,
      position,
    }));
    const [first] = await api.db.insert(productMedia).values(values).returning();
    const body = uploadRequest(productId, { type, files });
    await api.refuse("post", "/media/uploads", 409, "media_limit_reached", body);

    // A deleted item makes room, and cannot come back once the room is taken.
    await api.send("delete", `/media/${first?.id}`, 200);
    const { media } = await createUpload(productId, { type, files });
    const restore = `/media/${first?.id}/restore`;
    await api.refuse("post", restore, 409, "media_limit_reached");

    // An abandoned upload does not count, is not listed and cannot be finalized.
    await age(media.id, "61 minutes");
    await api.refuse("post", `/media/${media.id}/finalize`, 409, "media_upload_expired");
    const { items } = await api.send<AdminProductMediaResponse>("post", restore, 200);
    expect(items).toHaveLength(limit);
    expect(idsOf(items)).not.toContain(media.id);
    expect(items.at(-1)?.id).toBe(first?.id);
  });
});

describe("originals", () => {
  const body = { file: { contentType: "image/jpeg", size: JPEG.length } };

  it("belong to edited images, are kept privately and cannot be replaced", async () => {
    const { id } = await draft();
    const photo = await uploaded(id);
    const path = (media: AdminMedia) => `/media/${media.id}/original`;
    await api.refuse("post", path(photo), 422, "media_original_not_allowed", body);

    const edited = await uploaded(id, { provenance: "edited" });
    // The first upload is given up and replaced by another one.
    await api.send("post", path(edited), 201, body);
    const { uploads } = await api.send<CreateMediaUploadResponse>("post", path(edited), 201, body);
    await api.refuse("post", `${path(edited)}/finalize`, 409, "media_upload_missing");
    await putAll(uploads, JPEG);
    const kept = await api.send<AdminMedia>("post", `${path(edited)}/finalize`, 200);
    expect(kept).toMatchObject({ hasOriginal: true, status: "processing" });
    expect(JSON.stringify(kept)).not.toContain("originals/");
    expect(await api.send("post", `${path(edited)}/finalize`, 200)).toEqual(kept);
    await api.refuse("post", path(edited), 409, "media_original_exists", body);
    expect(await jobsOf(edited.id)).toHaveLength(1);
  });

  it("wait until the edited image is uploaded", async () => {
    const { media } = await createUpload((await draft()).id, { provenance: "edited" });
    await api.refuse("post", `/media/${media.id}/original`, 409, "media_not_uploaded", body);
    await api.refuse("post", `/media/${media.id}/original/finalize`, 404, "not_found");
  });
});

describe("the gallery", () => {
  it("is put in a new order that names every item once", async () => {
    const { id } = await draft();
    const ids = [(await uploaded(id)).id, (await uploaded(id)).id, (await uploaded(id)).id];
    const path = `/products/${id}/media/order`;
    const order = [ids[2], ids[0], ids[1]];
    const changed = await api.send<AdminProductMediaResponse>("put", path, 200, { ids: order });
    expect(idsOf(changed.items)).toEqual(order);
    for (const wrong of [ids.slice(1), [...ids, UNKNOWN_ID], [ids[0], ids[0], ids[1]]]) {
      await api.refuse("put", path, 409, "order_outdated", { ids: wrong });
    }
    expect(idsOf((await gallery(id)).items)).toEqual(order);
  });

  it("does not change the product's version", async () => {
    const product = await draft();
    const media = await uploaded(product.id);
    await api.send("patch", `/media/${media.id}`, 200, { altTexts: { pl: "Test" } });
    await api.send("post", `/media/${media.id}/primary`, 200);
    await api.send("delete", `/media/${media.id}`, 200);
    const after = await api.send<AdminProduct>("get", `/products/${product.id}`, 200);
    expect(after.version).toBe(product.version);
  });

  it("is only shown for a product that exists", async () => {
    await api.refuse("get", `/products/${UNKNOWN_ID}/media`, 404, "not_found");
    await api.refuse("patch", `/media/${UNKNOWN_ID}`, 404, "not_found", {});
  });

  it("has one primary image, never made by AI and never a video", async () => {
    const { id } = await draft();
    const first = await uploaded(id);
    const second = await uploaded(id, { provenance: "edited" });
    const generated = await uploaded(id, { provenance: "ai_generated" });
    const [video] = await api.db
      .insert(productMedia)
      .values({ productId: id, type: "video", provenance: "photo", status: "processing" })
      .returning();
    for (const media of [first, second]) {
      const { items } = await api.send<AdminProductMediaResponse>(
        "post",
        `/media/${media.id}/primary`,
        200,
      );
      expect(idsOf(items.filter(({ primary }) => primary))).toEqual([media.id]);
    }
    for (const media of [generated, video]) {
      const path = `/media/${media?.id}/primary`;
      await api.refuse("post", path, 422, "media_primary_not_allowed");
    }
  });

  it("deletes softly and restores, but not after the files are gone", async () => {
    const { id } = await draft();
    const media = await uploaded(id);
    await api.send("post", `/media/${media.id}/primary`, 200);
    const removed = await api.send<AdminProductMediaResponse>("delete", `/media/${media.id}`, 200);
    expect(removed.items).toEqual([]);
    expect(idsOf(removed.deleted)).toEqual([media.id]);
    await api.refuse("patch", `/media/${media.id}`, 404, "not_found", {});

    const restore = `/media/${media.id}/restore`;
    const restored = await api.send<AdminProductMediaResponse>("post", restore, 200);
    expect(restored.deleted).toEqual([]);
    expect(restored.items).toMatchObject([{ id: media.id, primary: false, deletedAt: null }]);

    const longAgo = new Date(Date.now() - 31 * 24 * 60 * 60_000);
    for (const dates of [
      { deletedAt: new Date(), purgedAt: new Date() },
      // The purge has not run, or failed halfway: some files may be gone.
      { deletedAt: longAgo, purgedAt: null },
    ]) {
      await api.db.update(productMedia).set(dates).where(eq(productMedia.id, media.id));
      await api.refuse("post", restore, 409, "media_purged");
      expect((await gallery(id)).deleted).toEqual([]);
    }
  });

  it("forgets an unfinished upload that is deleted", async () => {
    const { id } = await draft();
    const { media } = await createUpload(id);
    expect(await api.send("delete", `/media/${media.id}`, 200)).toEqual({ items: [], deleted: [] });
  });
});

describe("texts and tags", () => {
  it("keeps the alt texts that are left out and removes the ones set to null", async () => {
    const media = await uploaded((await draft()).id);
    const path = `/media/${media.id}`;
    await api.send("patch", path, 200, { altTexts: { pl: "Test PL", en: "Test EN" } });
    const changed = await api.send<AdminMedia>("patch", path, 200, {
      altTexts: { en: null, uk: "Тест" },
    });
    expect(changed.altTexts).toEqual({ pl: "Test PL", uk: "Тест" });
    await api.refuse("patch", path, 400, "validation_failed", { altTexts: { pl: " " } });
  });

  it("only point to variants and add-on choices of the same product", async () => {
    const bed = await api.published({ kind: "accessory", categoryId: null });
    const withGroup = async () => {
      const product = await draft();
      return api.send<AdminProduct>("post", `/products/${product.id}/addon-groups`, 201, {
        version: product.version,
        variantIds: [variantId(bed)],
      });
    };
    const product = await withGroup();
    const other = await withGroup();
    const choiceOf = ({ addonGroups }: AdminProduct) => addonGroups[0]?.choices[0]?.id ?? "";
    const media = await uploaded(product.id);
    const path = `/media/${media.id}`;

    const tags = { variantId: variantId(product), addonChoiceIds: [choiceOf(product)] };
    expect(await api.send("patch", path, 200, tags)).toMatchObject(tags);

    const refuse = async (body: object) =>
      (await api.refuse("patch", path, 422, "media_tag_invalid", body)).fields;
    expect(await refuse({ variantId: variantId(other) })).toEqual(["variantId"]);
    expect(await refuse({ variantId: variantId(bed) })).toEqual(["variantId"]);
    expect(await refuse({ addonChoiceIds: [choiceOf(product), choiceOf(other)] })).toEqual([
      "addonChoiceIds.1",
    ]);
    expect((await gallery(product.id)).items[0]).toMatchObject(tags);

    // Removing the choice from the product removes the tag.
    await api.send(
      "patch",
      `/products/${product.id}/addon-groups/${product.addonGroups[0]?.id}`,
      200,
      {
        version: product.version,
        variantIds: [],
      },
    );
    expect((await gallery(product.id)).items[0]?.addonChoiceIds).toEqual([]);
    const none = { variantId: null };
    expect(await api.send("patch", path, 200, none)).toMatchObject(none);
  });
});

describe("publishing", () => {
  const refusePublish = async ({ id, version }: AdminProduct) => {
    const path = `/products/${id}/publish`;
    return (await api.refuse("post", path, 422, "product_not_publishable", { version })).fields;
  };

  it.each(["product", "accessory"])(
    "needs a ready primary image with every alt text (%s)",
    async (kind) => {
      const product = await api.completeDraft({ kind });
      const [image] = (await gallery(product.id)).items;
      const path = `/media/${image?.id}`;
      await api.send("patch", path, 200, { altTexts: { en: null, uk: null } });
      expect(await refusePublish(product)).toEqual([
        "primaryImage.altTexts.en",
        "primaryImage.altTexts.uk",
      ]);
      await api.send("delete", path, 200);
      const waiting = await uploaded(product.id);
      await api.send("post", `/media/${waiting.id}/primary`, 200);
      expect(await refusePublish(product)).toEqual(["primaryImage"]);
    },
  );

  it.each(["published", "hidden"])("keeps the primary image of a %s product", async (status) => {
    let product = await api.published();
    if (status === "hidden") product = await api.act(product, "hide");
    const [image] = (await gallery(product.id)).items;
    const path = `/media/${image?.id}`;
    const waiting = await uploaded(product.id);
    const code = "product_not_publishable";
    await api.refuse("delete", path, 422, code);
    await api.refuse("patch", path, 422, code, { altTexts: { en: null } });
    await api.refuse("post", `/media/${waiting.id}/primary`, 422, code);
    expect((await gallery(product.id)).items[0]).toEqual(image);
    // Other media is free to go.
    await api.send("delete", `/media/${waiting.id}`, 200);
  });

  it("lets a product published before the rule be edited and fixed step by step", async () => {
    const product = await api.published();
    await api.db.delete(productMedia).where(eq(productMedia.productId, product.id));
    await api.send("patch", `/products/${product.id}`, 200, {
      version: product.version,
      translations: { pl: { name: product.translations.pl?.name, seoTitle: "Test" } },
    });
    const media = await uploaded(product.id);
    await api.send("post", `/media/${media.id}/primary`, 200);
    await api.send("patch", `/media/${media.id}`, 200, { altTexts: { pl: "Test" } });
  });

  it("never ends without a primary image when it is deleted at the same time", async () => {
    for (let round = 0; round < 5; round += 1) {
      const { id, version } = await api.completeDraft();
      const [image] = (await gallery(id)).items;
      await Promise.allSettled([
        api.send("post", `/products/${id}/publish`, 200, { version }),
        api.send("delete", `/media/${image?.id}`, 200),
      ]);
      const { status } = await api.send<AdminProduct>("get", `/products/${id}`, 200);
      const { items } = await gallery(id);
      expect([status, items.length]).toEqual(
        status === "published" ? ["published", 1] : ["draft", 0],
      );
    }
  });

  it("restores an archived product without an image as a draft", async () => {
    const archived = await api.act(await api.published(), "archive");
    await api.db.delete(productMedia).where(eq(productMedia.productId, archived.id));
    expect((await api.act(archived, "restore")).status).toBe("draft");
  });
});

it("refreshes the pages of a published product, and none of a draft", async () => {
  const product = await api.published();
  const [image] = (await gallery(product.id)).items;
  const change = (id?: string) => () =>
    api.send("patch", `/media/${id}`, 200, { altTexts: { pl: "Another test" } });
  expect(await api.tagsOf(change(image?.id))).toContain(cacheTags.product(product.id));
  const hidden = await uploaded((await draft()).id);
  expect(await api.tagsOf(change(hidden.id))).toEqual([]);
});

it("keeps the media of a deleted draft for the purge job", async () => {
  const { id } = await draft();
  const media = await uploaded(id);
  const { media: pending } = await createUpload(id);
  await api.send("delete", `/products/${id}`, 204);
  expect(await api.db.$count(products, eq(products.id, id))).toBe(0);
  const [row] = await api.db.select().from(productMedia).where(eq(productMedia.id, media.id));
  expect(row).toMatchObject({ productId: null, deletedAt: expect.any(Date) as Date });
  expect(await api.db.$count(productMedia, eq(productMedia.id, pending.id))).toBe(0);
  await api.refuse("post", `/media/${media.id}/restore`, 404, "not_found");
});

it("records why processing failed, with a reason the admin knows", async () => {
  const { id } = await draft();
  const small = await uploaded(id);
  const broken = await uploaded(id);
  await markMediaFailed(api.db, small.id, { code: "image_too_small", message: "" });
  await markMediaFailed(api.db, broken.id, { code: "ENOSPC", message: "" });
  // Repeated by the queue.
  await markMediaFailed(api.db, small.id, { code: "interrupted", message: "" });
  expect((await gallery(id)).items).toMatchObject([
    { status: "failed", failureReason: "image_too_small" },
    { status: "failed", failureReason: "unexpected_error" },
  ]);
});

it("gives the storefront ready media with the URLs of its files", async () => {
  const { id } = await draft();
  await uploaded(id); // Not ready.
  const mediaId = await addPrimaryImage(api.db, id);
  const key = (width: number, format: string) => `p/${mediaId}/abc-${width}.${format}`;
  await api.db.insert(productMediaFiles).values(
    (
      [
        ["webp", 320],
        ["avif", 640],
        ["avif", 320],
      ] as const
    ).map(([format, width]) => ({
      key: key(width, format),
      mediaId,
      kind: "image" as const,
      format,
      width,
      height: width,
    })),
  );
  const files = [
    { format: "avif", width: 320, url: storage.publicUrl(key(320, "avif")) },
    { format: "avif", width: 640, url: storage.publicUrl(key(640, "avif")) },
    { format: "webp", width: 320, url: storage.publicUrl(key(320, "webp")) },
  ];
  const media = await loadPublicMedia(api.db, storage, id, "uk");
  expect(media).toMatchObject([
    { id: mediaId, primary: true, provenance: "photo", alt: "Test alt text", files, frames: [] },
  ]);
  const admin = (await gallery(id)).items.find((item) => item.id === mediaId);
  expect(admin?.files).toEqual(media[0]?.files);
});
