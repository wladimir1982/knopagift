// The daily clean-up of deleted media (ADR-0011): cached pages may still show a deleted picture for
// a while, and a mistake can be undone, so the public files go 30 days after the deletion.
import { Inject, Injectable, Logger } from "@nestjs/common";
import { and, eq, isNull, lt, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { DATABASE, type Database } from "../db/database.tokens";
import { productMedia, productMediaFiles } from "../db/schema";
import { defineJob } from "../jobs/job-definition";
import type { JobContext, JobHandler } from "../jobs/job-handler";
import { MEDIA_STORAGE, type MediaStorage } from "../media-storage/media-storage";

export const PURGE_AFTER_DAYS = 30;

const PurgeJobSchema = z.object({});

export const mediaPurgeJob = defineJob({
  name: "media-purge",
  schema: PurgeJobSchema,
  schedule: { cron: "30 3 * * *", timeZone: "Europe/Warsaw" },
});

/**
 * Deletes the public files of media deleted more than 30 days ago, by the keys in the database. The
 * private files stay: the original is evidence of what was photographed. So does the row, which
 * knows their keys. Rows of uploads that were never finished are deleted.
 */
@Injectable()
export class MediaPurgeHandler implements JobHandler<z.infer<typeof PurgeJobSchema>> {
  readonly job = mediaPurgeJob;
  private readonly logger = new Logger(MediaPurgeHandler.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
  ) {}

  async run(_data: object, { signal }: JobContext): Promise<void> {
    await this.db
      .delete(productMedia)
      .where(and(eq(productMedia.status, "pending"), olderThan(productMedia.createdAt, 1)));

    const due = await this.db.select({ id: productMedia.id }).from(productMedia).where(purgeable());
    const errors: unknown[] = [];
    for (const { id } of due) {
      signal.throwIfAborted();
      try {
        await this.purge(id);
      } catch (error) {
        // One file that cannot be deleted must not keep the others; the job is retried.
        errors.push(error);
      }
    }
    if (due.length > 0) {
      this.logger.log(`Purged ${due.length - errors.length} of ${due.length} deleted media items`);
    }
    if (errors.length > 0) throw new AggregateError(errors, "Some media was not purged");
  }

  private async purge(id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      // Locked, and checked again: it may have been restored since the list was read.
      const [media] = await tx
        .select({ id: productMedia.id })
        .from(productMedia)
        .where(and(eq(productMedia.id, id), purgeable()))
        .for("update");
      if (!media) return;
      const files = await tx
        .select({ key: productMediaFiles.key })
        .from(productMediaFiles)
        .where(eq(productMediaFiles.mediaId, id));
      for (const { key } of files) await this.storage.delete({ bucket: "media", key });
      await tx.delete(productMediaFiles).where(eq(productMediaFiles.mediaId, id));
      await tx
        .update(productMedia)
        .set({ purgedAt: sql`now()` })
        .where(eq(productMedia.id, id));
    });
  }
}

function purgeable(): SQL | undefined {
  return and(isNull(productMedia.purgedAt), olderThan(productMedia.deletedAt, PURGE_AFTER_DAYS));
}

/** NULL is never older. */
function olderThan(
  column: typeof productMedia.createdAt | typeof productMedia.deletedAt,
  days: number,
): SQL {
  return lt(column, sql`now() - make_interval(days => ${days})`);
}
