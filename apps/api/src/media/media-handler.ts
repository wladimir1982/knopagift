// What the jobs that process media have in common (ADR-0011; #74, #75): the item's state, its files
// in the public bucket and the storefront. media-image.ts and media-video.ts make the files.
import type { Readable } from "node:stream";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { and, eq, isNull, notInArray } from "drizzle-orm";
import {
  STOREFRONT_REVALIDATOR,
  type StorefrontRevalidator,
} from "../catalog/storefront-revalidator";
import { productTags } from "../catalog/storefront-tags";
import { DATABASE, type Database, type Transaction } from "../db/database.tokens";
import { productMedia, productMediaFiles } from "../db/schema";
import type { JobDefinition } from "../jobs/job-definition";
import type { JobContext, JobFailure, JobHandler } from "../jobs/job-handler";
import { MEDIA_STORAGE, type MediaBody, type MediaStorage } from "../media-storage/media-storage";
import type { Placeholder, Size } from "./image-pipeline";
import { markMediaFailed } from "./media-failure";
import type { MediaJobData } from "./media-jobs";
import type { MediaRow, SourceRow } from "./media.repository";

/** The keys contain a content hash, so a file never changes. */
const PUBLIC_CACHE_CONTROL = "public, max-age=31536000, immutable";

/** Another attempt has finished the item, or it was purged: there is nothing left to do. */
class SupersededError extends Error {}

export type MediaWithSources = MediaRow & { sources: SourceRow[] };

/** What product_media gets when the item becomes ready. */
export interface MediaResult extends Size, Placeholder {
  contentHash: string;
  /** Videos only. */
  durationMs?: number;
}

/**
 * Safe to repeat. Rows of the files are written before the files, so whatever an interrupted attempt
 * leaves in the public bucket is known and can be deleted; the API shows files of ready media only.
 */
@Injectable()
export abstract class MediaHandler implements JobHandler<MediaJobData> {
  abstract readonly job: JobDefinition<MediaJobData>;
  protected readonly logger = new Logger(this.constructor.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
    @Inject(STOREFRONT_REVALIDATOR) private readonly revalidator: StorefrontRevalidator,
  ) {}

  /** Makes the public files with addFiles() and putFile(), and adds their keys to `keys`. */
  protected abstract process(
    media: MediaWithSources,
    keys: string[],
    signal: AbortSignal,
  ): Promise<MediaResult>;

  async run({ mediaId }: MediaJobData, { signal }: JobContext): Promise<void> {
    const startedAt = performance.now();
    const media = await this.db.query.productMedia.findFirst({
      where: { id: mediaId, status: "processing", purgedAt: { isNull: true } },
      with: { sources: { orderBy: { position: "asc" } } },
    });
    if (!media) return; // Done by an earlier attempt.
    const keys: string[] = [];
    try {
      const result = await this.process(media, keys, signal);
      signal.throwIfAborted();
      await this.finish(mediaId, keys, result);
    } catch (error) {
      if (!(error instanceof SupersededError)) throw error;
      this.logger.warn(error.message);
      return;
    }
    const seconds = ((performance.now() - startedAt) / 1000).toFixed(1);
    this.logger.log(`Processed ${media.type} ${mediaId}: ${keys.length} files in ${seconds} s`);
  }

  async onPermanentFailure({ mediaId }: MediaJobData, failure: JobFailure): Promise<void> {
    await markMediaFailed(this.db, mediaId, failure);
  }

  /** Records files that are about to be uploaded. */
  protected async addFiles(
    mediaId: string,
    files: readonly Omit<typeof productMediaFiles.$inferInsert, "mediaId">[],
  ): Promise<void> {
    await this.whileProcessing(mediaId, (tx) =>
      tx
        .insert(productMediaFiles)
        .values(files.map((file) => ({ ...file, mediaId })))
        .onConflictDoNothing(),
    );
  }

  protected async putFile(key: string, body: MediaBody, contentType: string): Promise<void> {
    await this.storage.put({ bucket: "media", key }, body, {
      contentType,
      cacheControl: PUBLIC_CACHE_CONTROL,
    });
  }

  protected async openSource({ id, key }: SourceRow): Promise<Readable> {
    if (key === null) throw new Error(`Media source ${id} was not finalized`);
    return (await this.storage.get({ bucket: "media-private", key })).stream;
  }

  /** Deletes files the result does not have and makes the item ready, unless another attempt has. */
  private async finish(
    mediaId: string,
    keys: readonly string[],
    result: MediaResult,
  ): Promise<void> {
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
}

export function masterOf({ id, sources }: MediaWithSources): SourceRow {
  const master = sources.find(({ role }) => role === "master");
  if (!master) throw new Error(`Media ${id} has no master`);
  return master;
}
