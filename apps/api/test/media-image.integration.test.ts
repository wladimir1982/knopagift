// The job that makes the public files of photos and 360° sets (#74). What the files look like is
// tested in src/media/image-pipeline.test.ts.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cacheTags, type MediaProvenance, type MediaType } from "@knopagift/contracts";
import { eq, sql } from "drizzle-orm";
import { Pool } from "pg";
import sharp from "sharp";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { createDatabase } from "../src/db/database";
import type { Database } from "../src/db/database.tokens";
import { productMedia, productMediaFiles, productMediaSources } from "../src/db/schema";
import { JobQueue } from "../src/jobs/job-queue";
import { MediaImageHandler } from "../src/media/media-image";
import { mediaImageJob } from "../src/media/media-jobs";
import { loadOneAdminMedia } from "../src/media/media.repository";
import { LocalMediaStorage } from "../src/media-storage/local-media-storage";
import { createCategory, createProduct } from "./support/catalog-fixtures";
import { redOverBlue } from "./support/image-samples";
import { WAIT, startWorker, stopAllWorkers } from "./support/job-helpers";
import { createTestDatabase, type TestDatabase } from "./support/test-database";

let directory: string;
let database: TestDatabase;
let pool: Pool;
let db: Database;
let storage: LocalMediaStorage;
let productId: string;
let photo: Buffer;
const revalidate = vi.fn<(tags: readonly string[]) => Promise<void>>();

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "knopagift-image-"));
  database = await createTestDatabase({ migrate: true });
  pool = new Pool({ connectionString: database.url, max: 4 });
  db = createDatabase(pool);
  storage = new LocalMediaStorage({ directory, origin: "http://localhost:4000", secret: "test" });
  const categoryId = await createCategory(db);
  ({ productId } = await createProduct(db, { status: "published", categoryId }));
  // 1200 wide: four widths in two formats, and the link preview.
  photo = await redOverBlue(1200, 1300).jpeg().toBuffer();
});

afterEach(async () => {
  await stopAllWorkers();
  vi.restoreAllMocks();
  revalidate.mockReset().mockResolvedValue();
});

afterAll(async () => {
  await pool.end();
  await database.drop();
  await rm(directory, { recursive: true, force: true });
});

function run(mediaId: string, signal = new AbortController().signal): Promise<void> {
  const handler = new MediaImageHandler(db, storage, { revalidate });
  return handler.run({ mediaId }, { id: "test", attempt: 1, signal });
}

/** An item as finalize leaves it: its files are in the private bucket, its job is queued. */
async function uploaded(
  files: readonly Buffer[],
  options: { type?: MediaType; provenance?: MediaProvenance } = {},
): Promise<string> {
  const { type = "image", provenance = "photo" } = options;
  const [media] = await db
    .insert(productMedia)
    .values({
      productId,
      type,
      provenance,
      status: "processing",
    })
    .returning();
  if (!media) throw new Error("No media was created");
  for (const [position, file] of files.entries()) {
    const key = `masters/${media.id}/${position}`;
    await storage.put({ bucket: "media-private", key }, file, { contentType: "image/jpeg" });
    await db.insert(productMediaSources).values({
      mediaId: media.id,
      role: type === "spin" ? "frame" : "master",
      position,
      contentType: "image/jpeg",
      size: file.length,
      key,
    });
  }
  return media.id;
}

const load = (id: string) => loadOneAdminMedia(db, storage, id);
const fileRows = (id: string) =>
  db.select().from(productMediaFiles).where(eq(productMediaFiles.mediaId, id));

async function addFile(mediaId: string, key: string): Promise<void> {
  await storage.put({ bucket: "media", key }, Buffer.from("old"), { contentType: "image/webp" });
  const size = { width: 320, height: 320 };
  await db
    .insert(productMediaFiles)
    .values({ mediaId, key, kind: "image", format: "webp", ...size });
}

async function publicObject(key: string) {
  return storage.head({ bucket: "media", key });
}

it("makes a photo ready with its public files", async () => {
  const id = await uploaded([photo]);
  await run(id);
  const media = await load(id);
  expect(media).toMatchObject({ status: "ready", width: 1200, height: 1300, failureReason: null });
  expect(media.dominantColor).toMatch(/^#[0-9a-f]{6}$/);
  expect(media.thumbHash).toBeTruthy();
  expect(media.files.map(({ kind, format, width }) => `${kind} ${format} ${width}`)).toEqual([
    ...[320, 480, 640, 960].map((width) => `image avif ${width}`),
    ...[320, 480, 640, 960].map((width) => `image webp ${width}`),
    "og jpeg 1200",
  ]);

  const row = await db.query.productMedia.findFirst({ where: { id } });
  for (const { key, format } of await fileRows(id)) {
    expect(key.startsWith(`p/${id}/${row?.contentHash}-`)).toBe(true);
    expect(await publicObject(key)).toMatchObject({
      contentType: `image/${format}`,
      cacheControl: "public, max-age=31536000, immutable",
    });
  }
  // The product is published: its pages show the new photo.
  expect(revalidate).toHaveBeenCalledOnce();
  expect(revalidate.mock.calls[0]?.[0]).toContain(cacheTags.product(productId));

  await run(id); // Safe to repeat.
  expect(await load(id)).toEqual(media);
  expect(revalidate).toHaveBeenCalledOnce();
});

it("makes no link preview of an AI-generated image", async () => {
  const id = await uploaded([photo], { provenance: "ai_generated" });
  await run(id);
  const { status, files } = await load(id);
  expect(status).toBe("ready");
  expect(files.map(({ kind }) => kind)).not.toContain("og");
});

it("brings the frames of a 360° set to one size, in order", async () => {
  const wide = await redOverBlue(1600, 1200).jpeg().toBuffer();
  const tall = await redOverBlue(1300, 1250).jpeg().toBuffer();
  // Equal frames too: each has files of its own.
  const id = await uploaded([wide, tall, wide, wide, wide, wide, wide, wide], { type: "spin" });
  await run(id);
  const media = await load(id);
  expect(media).toMatchObject({ status: "ready", width: 1300, height: 1200, files: [] });
  expect(media.frames).toHaveLength(8);
  for (const { files } of media.frames) {
    expect(files.map(({ kind, format, width }) => `${kind} ${format} ${width}`)).toEqual([
      "image avif 640",
      "image avif 960",
      "image avif 1280",
      "image webp 640",
      "image webp 960",
      "image webp 1280",
    ]);
    expect(files.map(({ height }) => height)).toEqual([591, 886, 1182, 591, 886, 1182]);
  }
  expect(await fileRows(id)).toHaveLength(48);
});

it("continues after a storage error, and shows no files until all exist", async () => {
  const id = await uploaded([photo]);
  const put = storage.put.bind(storage);
  let calls = 0;
  vi.spyOn(storage, "put").mockImplementation((...args) =>
    ++calls === 4 ? Promise.reject(new Error("Test")) : put(...args),
  );
  // Not a PermanentJobError, so the queue retries it.
  await expect(run(id)).rejects.toThrow(/^Test$/);
  expect(await load(id)).toMatchObject({ status: "processing", files: [] });
  // Every file that may exist is known to the purge job.
  expect(await fileRows(id)).toHaveLength(9);
  await run(id);
  expect((await load(id)).files).toHaveLength(9);
});

it("deletes files of an earlier version of the settings", async () => {
  const id = await uploaded([photo]);
  const key = `p/${id}/old-320.webp`;
  await addFile(id, key);
  await run(id);
  expect((await fileRows(id)).map((row) => row.key)).not.toContain(key);
  expect(await publicObject(key)).toBeUndefined();
});

/** Runs `change` during the second upload of the next attempt. */
function duringUpload(change: () => Promise<unknown>) {
  const put = storage.put.bind(storage);
  const spy = vi.spyOn(storage, "put").mockImplementation(async (...args) => {
    if (spy.mock.calls.length === 2) await change();
    await put(...args);
  });
  return spy;
}

it("stops when the attempt is aborted", async () => {
  const id = await uploaded([photo]);
  const controller = new AbortController();
  const put = duringUpload(() => Promise.resolve(controller.abort()));
  await expect(run(id, controller.signal)).rejects.toThrow();
  expect(put).toHaveBeenCalledTimes(2);
  expect((await load(id)).status).toBe("processing");
});

it("finishes media deleted in the meantime, so that it can be restored", async () => {
  const id = await uploaded([photo]);
  duringUpload(() =>
    db
      .update(productMedia)
      .set({ deletedAt: sql`now()` })
      .where(eq(productMedia.id, id)),
  );
  await run(id);
  expect((await load(id)).status).toBe("ready");
  expect(revalidate).not.toHaveBeenCalled();
});

it("leaves the files alone when another attempt has finished the item", async () => {
  const id = await uploaded([photo]);
  const key = `p/${id}/other-320.webp`;
  duringUpload(async () => {
    // Another version of the worker: its keys differ.
    await db.delete(productMediaFiles).where(eq(productMediaFiles.mediaId, id));
    await addFile(id, key);
    await db
      .update(productMedia)
      .set({ status: "ready", width: 1200, height: 1300, contentHash: "other" })
      .where(eq(productMedia.id, id));
  });
  await run(id);
  expect((await fileRows(id)).map((row) => row.key)).toEqual([key]);
  expect(await publicObject(key)).toBeDefined();
  const row = await db.query.productMedia.findFirst({ where: { id } });
  expect(row?.contentHash).toBe("other");
});

it("adds no files of further frames once the item is purged", async () => {
  const id = await uploaded(
    Array.from({ length: 8 }, () => photo),
    { type: "spin" },
  );
  duringUpload(async () => {
    await db.delete(productMediaFiles).where(eq(productMediaFiles.mediaId, id));
    await db
      .update(productMedia)
      .set({ deletedAt: sql`now()`, purgedAt: sql`now()` })
      .where(eq(productMedia.id, id));
  });
  await run(id);
  expect(await fileRows(id)).toEqual([]);
  expect((await load(id)).status).toBe("processing");
});

it("stays ready when the storefront cannot be told", async () => {
  revalidate.mockRejectedValue(new Error("Test"));
  const id = await uploaded([photo]);
  await run(id);
  expect((await load(id)).status).toBe("ready");
});

it("refuses a set with one unreadable frame before any file is public", async () => {
  const frames = [...Array.from({ length: 7 }, () => photo), Buffer.from("not a photo")];
  const id = await uploaded(frames, { type: "spin" });
  await expect(run(id)).rejects.toMatchObject({ code: "image_unreadable" });
  expect(await fileRows(id)).toEqual([]);
});

it("marks photos that can never work as failed at once, without retries", async () => {
  const bomb = await sharp({ create: { width: 1, height: 1, channels: 3, background: "red" } })
    .png()
    .toBuffer();
  bomb.writeUInt32BE(20_000, 16);
  bomb.writeUInt32BE(20_000, 20);
  const refused = {
    image_too_small: await redOverBlue(1199, 1600).jpeg().toBuffer(),
    image_too_many_pixels: bomb,
    image_unreadable: photo.subarray(0, photo.length / 2),
  };
  const started = vi.spyOn(MediaImageHandler.prototype, "run");
  await startWorker(database.url, [MediaImageHandler], {}, { MEDIA_LOCAL_DIR: directory });
  const queue = new JobQueue(pool);
  try {
    const ids = new Map<string, string>();
    for (const [reason, file] of Object.entries(refused)) {
      const mediaId = await uploaded([file]);
      ids.set(reason, mediaId);
      await queue.enqueue(mediaImageJob, { mediaId });
    }
    await vi.waitFor(async () => {
      for (const [reason, id] of ids) {
        expect(await load(id)).toMatchObject({ status: "failed", failureReason: reason });
      }
    }, WAIT);
    expect(started).toHaveBeenCalledTimes(3);
  } finally {
    await queue.beforeApplicationShutdown();
  }
});
