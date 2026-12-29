import { MediaFailureReasonSchema } from "@knopagift/contracts";
import { and, eq } from "drizzle-orm";
import type { Database } from "../db/database.tokens";
import { productMedia } from "../db/schema";
import { JOB_FAILURE_CODES, type JobFailure } from "../jobs/job-handler";

/**
 * For `onPermanentFailure` of the media jobs: marks the media as failed, with the failure's code as
 * the reason when the admin knows it. Safe to repeat; a media item that is not being processed any
 * more stays as it is.
 */
export async function markMediaFailed(
  db: Database,
  mediaId: string,
  failure: JobFailure,
): Promise<void> {
  const reason = MediaFailureReasonSchema.safeParse(failure.code);
  await db
    .update(productMedia)
    .set({
      status: "failed",
      failureReason: reason.success ? reason.data : JOB_FAILURE_CODES.unexpected,
    })
    .where(and(eq(productMedia.id, mediaId), eq(productMedia.status, "processing")));
}
