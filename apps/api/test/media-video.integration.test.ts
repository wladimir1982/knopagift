// The job that processes videos (#75). What the files look like is tested in
// video-pipeline.integration.test.ts, the parts shared with photos in media-image.integration.test.ts.
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cacheTags, MEDIA_LIMITS } from "@knopagift/contracts";
import { eq } from "drizzle-orm";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createDatabase } from "../src/db/database";
import type { Database } from "../src/db/database.tokens";
import { productMedia, productMediaFiles, productMediaSources } from "../src/db/schema";
import { JobQueue } from "../src/jobs/job-queue";
import { mediaVideoJob } from "../src/media/media-jobs";
import { MediaVideoHandler } from "../src/media/media-video";
import { loadOneAdminMedia } from "../src/media/media.repository";
import { DEFAULT_VIDEO_SETTINGS, configureVideoProcessing } from "../src/media/video-pipeline";
import { LocalMediaStorage } from "../src/media-storage/local-media-storage";
import { createCategory, createProduct } from "./support/catalog-fixtures";
import { WAIT, startWorker, stopAllWorkers } from "./support/job-helpers";
import { createTestDatabase, type TestDatabase } from "./support/test-database";
import { ffmpeg, writeVideo } from "./support/video-samples";

let directory: string;
/** Where the job keeps its files while it runs. */
let temporary: string;
let database: TestDatabase;
let pool: Pool;
let db: Database;
let storage: LocalMediaStorage;
let productId: string;
let phoneVideo: Buffer;
const revalidate = vi.fn<(tags: readonly string[]) => Promise<void>>();

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "knopagift-video-job-"));
  temporary = join(directory, "tmp");
  await mkdir(temporary);
  database = await createTestDatabase({ migrate: true });
  pool = new Pool({ connectionString: database.url, max: 4 });
  db = createDatabase(pool);
  storage = new LocalMediaStorage({ directory, origin: "http://localhost:4000", secret: "test" });
  const categoryId = await createCategory(db);
  ({ productId } = await createProduct(db, { status: "published", categoryId }));
  phoneVideo = await sample("phone.mp4", (path) => writeVideo(path, { width: 360, height: 640 }));
});

beforeEach(() => {
  configureVideoProcessing({ ...DEFAULT_VIDEO_SETTINGS, preset: "ultrafast" });
  // os.tmpdir() reads them.
  for (const name of ["TMPDIR", "TEMP", "TMP"]) vi.stubEnv(name, temporary);
});

afterEach(async () => {
  await stopAllWorkers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  revalidate.mockReset().mockResolvedValue();
  configureVideoProcessing(DEFAULT_VIDEO_SETTINGS);
  expect(await readdir(temporary), "nothing is left on the disk").toEqual([]);
});

afterAll(async () => {
  await pool.end();
  await database.drop();
  await rm(directory, { recursive: true, force: true });
});

async function sample(name: string, write: (path: string) => Promise<void>): Promise<Buffer> {
  const path = join(directory, name);
  await write(path);
  return readFile(path);
}

function run(mediaId: string, signal = new AbortController().signal): Promise<void> {
  const handler = new MediaVideoHandler(db, storage, { revalidate });
  return handler.run({ mediaId }, { id: "test", attempt: 1, signal });
}

/** An item as finalize leaves it. */
async function uploaded(file: Buffer, size = file.length): Promise<string> {
  const [media] = await db
    .insert(productMedia)
    .values({ productId, type: "video", provenance: "photo", status: "processing" })
    .returning();
  if (!media) throw new Error("No media was created");
  const key = `masters/${media.id}/0`;
  const contentType = "video/mp4";
  await storage.put({ bucket: "media-private", key }, file, { contentType });
  await db
    .insert(productMediaSources)
    .values({ mediaId: media.id, role: "master", contentType, size, key });
  return media.id;
}

const load = (id: string) => loadOneAdminMedia(db, storage, id);
const fileRows = (id: string) =>
  db.select().from(productMediaFiles).where(eq(productMediaFiles.mediaId, id));

it("makes a video ready with its MP4 and poster", async () => {
  const id = await uploaded(phoneVideo);
  await run(id);
  const media = await load(id);
  expect(media).toMatchObject({ status: "ready", width: 360, height: 640, failureReason: null });
  expect(media.durationMs).toBeGreaterThan(950);
  expect(media.durationMs).toBeLessThan(1100);
  expect(media.dominantColor).toMatch(/^#[0-9a-f]{6}$/);
  expect(media.thumbHash).toBeTruthy();
  expect(media.files.map(({ kind, format, width }) => `${kind} ${format} ${width}`)).toEqual([
    "poster avif 320",
    "poster webp 320",
    "video mp4 360",
  ]);
  const row = await db.query.productMedia.findFirst({ where: { id } });
  for (const { key, kind, format } of await fileRows(id)) {
    expect(key.startsWith(`p/${id}/${row?.contentHash}-`)).toBe(true);
    expect(await storage.head({ bucket: "media", key })).toMatchObject({
      contentType: `${kind === "video" ? "video" : "image"}/${format}`,
      cacheControl: "public, max-age=31536000, immutable",
    });
  }
  // The product is published: its pages show the new video.
  expect(revalidate).toHaveBeenCalledOnce();
  expect(revalidate.mock.calls[0]?.[0]).toContain(cacheTags.product(productId));

  await run(id); // Safe to repeat.
  expect(await load(id)).toEqual(media);
  expect(revalidate).toHaveBeenCalledOnce();
});

it("continues after a storage error, and shows no files until all exist", async () => {
  const id = await uploaded(phoneVideo);
  vi.spyOn(storage, "put").mockRejectedValueOnce(new Error("Test"));
  // Not a PermanentJobError, so the queue retries it.
  await expect(run(id)).rejects.toThrow(/^Test$/);
  expect(await load(id)).toMatchObject({ status: "processing", files: [] });
  // Every file that may exist is known to the purge job.
  expect(await fileRows(id)).toHaveLength(3);
  await run(id);
  expect((await load(id)).files).toHaveLength(3);
});

it("stops when the attempt is aborted", async () => {
  const id = await uploaded(phoneVideo);
  await expect(run(id, AbortSignal.timeout(50))).rejects.toMatchObject({
    name: expect.stringMatching(/TimeoutError|AbortError/) as string,
  });
  expect(await load(id)).toMatchObject({ status: "processing", files: [] });
  expect(await fileRows(id)).toEqual([]);
});

it("marks videos that can never work as failed at once, without retries", async () => {
  const tiny = { width: 64, height: 64, rate: 5, sound: false, codec: "h264" } as const;
  const refused = {
    video_too_long: await uploaded(
      await sample("long.mp4", (path) => writeVideo(path, { ...tiny, seconds: 61 })),
    ),
    video_no_stream: await uploaded(
      await sample("sound.mp4", (path) => ffmpeg("-f", "lavfi", "-i", "sine=d=1", path)),
    ),
    video_unreadable: await uploaded(phoneVideo.subarray(0, phoneVideo.length / 2)),
    video_too_large: await uploaded(phoneVideo, MEDIA_LIMITS.maxVideoBytes + 1),
  };
  const started = vi.spyOn(MediaVideoHandler.prototype, "run");
  await startWorker(database.url, [MediaVideoHandler], {}, { MEDIA_LOCAL_DIR: directory });
  const queue = new JobQueue(pool);
  try {
    for (const mediaId of Object.values(refused)) await queue.enqueue(mediaVideoJob, { mediaId });
    await vi.waitFor(async () => {
      for (const [failureReason, id] of Object.entries(refused)) {
        expect(await load(id)).toMatchObject({ status: "failed", failureReason });
      }
    }, WAIT);
    expect(started).toHaveBeenCalledTimes(4);
  } finally {
    await queue.beforeApplicationShutdown();
  }
});
