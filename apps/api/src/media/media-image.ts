// The job for photos and 360° sets (ADR-0011, #74): reads the uploaded files from the private
// bucket and writes the public ones.
import { buffer } from "node:stream/consumers";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { and, eq, isNull, notInArray } from "drizzle-orm";
import {
  STOREFRONT_REVALIDATOR,
  type StorefrontRevalidator,
} from "../catalog/storefront-revalidator";
import { productTags } from "../catalog/storefront-tags";
import { DATABASE, type Database, type Transaction } from "../db/database.tokens";
import { productMedia, productMediaFiles } from "../db/schema";
import type { JobContext, JobFailure, JobHandler } from "../jobs/job-handler";
import { MEDIA_STORAGE, type MediaStorage } from "../media-storage/media-storage";
import {
  ProcessedImage,
  commonSize,
  contentHash,
  frameOutputs,
  measureImage,
  photoOutputs,
  type ImageOutput,
  type Placeholder,
  type Size,
} from "./image-pipeline";
import { markMediaFailed } from "./media-failure";
import { mediaImageJob, type MediaJobData } from "./media-jobs";
import type { MediaRow, SourceRow } from "./media.repository";

/** The keys contain a content hash, so a file never changes. */
const PUBLIC_CACHE_CONTROL = "public, max-age=31536000, immutable";

interface PublishedImage {
  hash: string;
  keys: string[];
  placeholder: Placeholder;
}

/** Another attempt has finished the item, or it was purged: there is nothing left to do. */
class SupersededError extends Error {}

/** What product_media gets when the item becomes ready. */
interface Result extends Size, Placeholder {
  contentHash: string;
}

/**
 * Safe to repeat: the same file gives the same keys. Rows of the files are written before the files,
 * so whatever an interrupted attempt leaves in the public bucket is known and can be deleted; the
 * API shows files of ready media only.
 */
@Injectable()
export class MediaImageHandler implements JobHandler<MediaJobData> {
  readonly job = mediaImageJob;
  private readonly logger = new Logger(MediaImageHandler.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
    @Inject(STOREFRONT_REVALIDATOR) private readonly revalidator: StorefrontRevalidator,
  ) {}

  async run({ mediaId }: MediaJobData, { signal }: JobContext): Promise<void> {
    try {
      await this.process(mediaId, signal);
    } catch (error) {
      if (!(error instanceof SupersededError)) throw error;
      this.logger.warn(error.message);
    }
  }

  async onPermanentFailure({ mediaId }: MediaJobData, failure: JobFailure): Promise<void> {
    await markMediaFailed(this.db, mediaId, failure);
  }

  private async process(mediaId: string, signal: AbortSignal): Promise<void> {
    const startedAt = performance.now();
    const media = await this.db.query.productMedia.findFirst({
      where: { id: mediaId, status: "processing", purgedAt: { isNull: true } },
      with: { sources: { orderBy: { position: "asc" } } },
    });
    if (!media) return; // Done by an earlier attempt.

    const keys: string[] = [];
    let result: Result;
    if (media.type === "spin") {
      const frames = media.sources.filter(({ role }) => role === "frame");
      result = await this.processFrames(frames, keys, signal);
    } else {
      const master = media.sources.find(({ role }) => role === "master");
      if (!master) throw new Error(`Media ${mediaId} has no master`);
      // An AI-generated image is never primary, so it needs no link preview.
      const og = media.provenance !== "ai_generated";
      result = await this.processPhoto(master, og, keys, signal);
    }
    signal.throwIfAborted();
    await this.finish(mediaId, keys, result);
    const seconds = ((performance.now() - startedAt) / 1000).toFixed(1);
    this.logger.log(`Processed ${media.type} ${mediaId}: ${keys.length} files in ${seconds} s`);
  }

  private async processPhoto(
    master: SourceRow,
    og: boolean,
    keys: string[],
    signal: AbortSignal,
  ): Promise<Result> {
    const source = await this.read(master);
    const size = await measureImage(source);
    const outputs = photoOutputs(size, { og });
    const image = await this.publish({ row: master, source, size, outputs, signal });
    keys.push(...image.keys);
    return { ...size, ...image.placeholder, contentHash: image.hash };
  }

  private async processFrames(
    frames: readonly SourceRow[],
    keys: string[],
    signal: AbortSignal,
  ): Promise<Result> {
    // All frames are measured first: their common size is needed, and a set with a frame
    // that is too small is refused before anything is public. (An incomplete file has a good header
    // and fails later.) Read twice instead of kept: 72 frames do not fit in memory.
    const sizes: Size[] = [];
    for (const frame of frames) {
      signal.throwIfAborted();
      sizes.push(await measureImage(await this.read(frame)));
    }
    const size = commonSize(sizes);
    const outputs = frameOutputs(size);
    const images: PublishedImage[] = [];
    for (const row of frames) {
      signal.throwIfAborted();
      const source = await this.read(row);
      const image = await this.publish({ row, source, size, outputs, signal });
      keys.push(...image.keys);
      images.push(image);
    }
    const [first] = images;
    if (!first) throw new Error("The 360° set has no frames");
    const hashes = images.map(({ hash }) => hash).join();
    return { ...size, ...first.placeholder, contentHash: contentHash(Buffer.from(hashes), size) };
  }

  /** Makes the public files of one source, one at a time: a photo uses a predictable share of CPU. */
  private async publish({
    row,
    source,
    size,
    outputs,
    signal,
  }: {
    row: SourceRow;
    source: Buffer;
    size: Size;
    outputs: readonly ImageOutput[];
    signal: AbortSignal;
  }): Promise<PublishedImage> {
    const { mediaId, position, role } = row;
    // The position keeps the keys of equal frames apart.
    const hash = contentHash(source, { size, position });
    const image = await ProcessedImage.decode(source, size);
    const placeholder = await image.placeholder();
    const files = outputs.map((output) => ({
      output,
      key: `p/${mediaId}/${hash}-${output.suffix}`,
    }));
    await this.whileProcessing(mediaId, (tx) =>
      tx
        .insert(productMediaFiles)
        .values(
          files.map(({ key, output: { kind, format, width, height } }) => ({
            key,
            mediaId,
            frameId: role === "frame" ? row.id : null,
            kind,
            format,
            width,
            height,
          })),
        )
        .onConflictDoNothing(),
    );
    for (const { key, output } of files) {
      signal.throwIfAborted();
      await this.storage.put({ bucket: "media", key }, await image.encode(output), {
        contentType: `image/${output.format}`,
        cacheControl: PUBLIC_CACHE_CONTROL,
      });
    }
    return { hash, keys: files.map(({ key }) => key), placeholder };
  }

  /** Deletes files the result does not have and makes the item ready, unless another attempt has. */
  private async finish(mediaId: string, keys: readonly string[], result: Result): Promise<void> {
    const tags = await this.whileProcessing(mediaId, async (tx, { productId, deletedAt }) => {
      // Left by an attempt that ran before a deploy changed the settings: their keys differ.
      const others = and(
        eq(productMediaFiles.mediaId, mediaId),
        notInArray(productMediaFiles.key, [...keys]),
      );
      const rows = await tx
        .select({ key: productMediaFiles.key })
        .from(productMediaFiles)
        .where(others);
      for (const { key } of rows) await this.storage.delete({ bucket: "media", key });
      await tx.delete(productMediaFiles).where(others);
      await tx
        .update(productMedia)
        .set({ status: "ready", ...result })
        .where(eq(productMedia.id, mediaId));
      // Deleted media becomes ready too: it can still be restored.
      return productId && !deletedAt ? productTags(tx, productId) : [];
    });
    if (tags.length === 0) return;
    try {
      await this.revalidator.revalidate([...new Set(tags)].sort());
    } catch (error) {
      // The media is ready, so another attempt would do nothing. Cached pages expire on their own.
      this.logger.error(`Storefront revalidation failed for media ${mediaId}: ${String(error)}`);
    }
  }

  /**
   * Changes the item's files under its lock. An attempt that stalled may go on after another one has
   * finished the item, or after it was purged; it must not touch the files then.
   */
  private whileProcessing<T>(
    mediaId: string,
    change: (tx: Transaction, media: MediaRow) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction(async (tx) => {
      const [media] = await tx
        .select()
        .from(productMedia)
        .where(
          and(
            eq(productMedia.id, mediaId),
            eq(productMedia.status, "processing"),
            isNull(productMedia.purgedAt),
          ),
        )
        .for("update");
      if (!media) throw new SupersededError(`Media ${mediaId} is not being processed any more`);
      return change(tx, media);
    });
  }

  private async read({ id, key }: SourceRow): Promise<Buffer> {
    if (key === null) throw new Error(`Media source ${id} was not finalized`);
    const { stream } = await this.storage.get({ bucket: "media-private", key });
    return buffer(stream);
  }
}
