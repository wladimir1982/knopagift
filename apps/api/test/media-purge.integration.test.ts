// The daily clean-up of deleted media (#73), without the queue around it.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createDatabase } from "../src/db/database";
import type { Database } from "../src/db/database.tokens";
import { productMedia, productMediaFiles, productMediaSources } from "../src/db/schema";
import { MediaPurgeHandler, mediaPurgeJob } from "../src/media/media-purge";
import { restorableIds } from "../src/media/media.repository";
import { LocalMediaStorage } from "../src/media-storage/local-media-storage";
import { createProduct } from "./support/catalog-fixtures";
import { createTestDatabase, type TestDatabase } from "./support/test-database";

let directory: string;
let database: TestDatabase;
let pool: Pool;
let db: Database;
let storage: LocalMediaStorage;
let productId: string;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "knopagift-purge-"));
  database = await createTestDatabase({ migrate: true });
  pool = new Pool({ connectionString: database.url, max: 2 });
  db = createDatabase(pool);
  storage = new LocalMediaStorage({ directory, origin: "http://localhost:4000", secret: "test" });
  ({ productId } = await createProduct(db));
});

afterAll(async () => {
  await pool.end();
  await database.drop();
  await rm(directory, { recursive: true, force: true });
});

function purge(): Promise<void> {
  const context = { id: "test", attempt: 1, signal: new AbortController().signal };
  return new MediaPurgeHandler(db, storage).run({}, context);
}

const daysAgo = (days: number) => sql`now() - make_interval(days => ${days})`;

/** A ready item with one public file and a private original. */
async function createMedia(deletedDaysAgo: number | null) {
  const [media] = await db
    .insert(productMedia)
    .values({
      productId,
      type: "image",
      provenance: "edited",
      status: "ready",
      width: 1200,
      height: 1200,
      deletedAt: deletedDaysAgo === null ? null : daysAgo(deletedDaysAgo),
    })
    .returning();
  if (!media) throw new Error("No media was created");
  const file = { bucket: "media" as const, key: `p/${media.id}/abc-320.avif` };
  const original = { bucket: "media-private" as const, key: `originals/${media.id}/test` };
  for (const ref of [file, original]) {
    await storage.put(ref, Buffer.from("test"), { contentType: "image/avif" });
  }
  const size = { width: 320, height: 320 };
  await db
    .insert(productMediaFiles)
    .values({ mediaId: media.id, key: file.key, kind: "image", format: "avif", ...size });
  await db.insert(productMediaSources).values({
    mediaId: media.id,
    role: "original",
    contentType: "image/avif",
    size: 4,
    key: original.key,
  });
  const state = async () => ({
    file: (await storage.head(file)) !== undefined,
    original: (await storage.head(original)) !== undefined,
    files: await db.$count(productMediaFiles, eq(productMediaFiles.mediaId, media.id)),
    purged: (await db.query.productMedia.findFirst({ where: { id: media.id } }))?.purgedAt != null,
  });
  return { id: media.id, state };
}

it("runs every day", () => {
  expect(mediaPurgeJob.schedule).toEqual({ cron: "30 3 * * *", timeZone: "Europe/Warsaw" });
});

it("deletes only the public files of media deleted more than 30 days ago", async () => {
  const shown = await createMedia(null);
  const recent = await createMedia(29);
  const old = await createMedia(31);
  await purge();
  const kept = { file: true, original: true, files: 1, purged: false };
  expect(await shown.state()).toEqual(kept);
  expect(await recent.state()).toEqual(kept);
  expect(await old.state()).toEqual({ file: false, original: true, files: 0, purged: true });
  await purge(); // Safe to repeat.
});

it("goes on after a file that cannot be deleted, and is retried", async () => {
  const broken = await createMedia(40);
  const fine = await createMedia(40);
  const remove = storage.delete.bind(storage);
  storage.delete = (ref) =>
    ref.key.includes(broken.id) ? Promise.reject(new Error("Test")) : remove(ref);
  await expect(purge()).rejects.toThrow("Some media was not purged");
  storage.delete = remove;
  expect((await fine.state()).purged).toBe(true);
  expect(await broken.state()).toMatchObject({ file: true, files: 1, purged: false });
  // Some of its files may be gone, so it is no longer offered for restoring.
  expect(await restorableIds(db, productId)).not.toContain(broken.id);
  await purge();
  expect((await broken.state()).purged).toBe(true);
});

it("removes uploads that were never finished, after a day", async () => {
  const values = [2, 0].map((days) => ({
    productId,
    type: "image" as const,
    provenance: "photo" as const,
    createdAt: daysAgo(days),
  }));
  const rows = await db.insert(productMedia).values(values).returning({ id: productMedia.id });
  await purge();
  const left = await Promise.all(
    rows.map(({ id }) => db.$count(productMedia, eq(productMedia.id, id))),
  );
  expect(left).toEqual([0, 1]);
});
