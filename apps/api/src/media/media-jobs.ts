// The jobs finalize queues. Photos and 360° sets are handled in media-image.ts; the handler of videos
// comes with #75, until then its jobs wait in the queue.
import type { MediaType } from "@knopagift/contracts";
import { z } from "zod";
import { defineJob, type JobDefinition } from "../jobs/job-definition";

const MediaJobSchema = z.object({ mediaId: z.uuid() });
export type MediaJobData = z.infer<typeof MediaJobSchema>;

/** Photos and the frames of 360° sets. */
export const mediaImageJob = defineJob({
  name: "media-image",
  schema: MediaJobSchema,
  // A 360° set of 72 frames makes 432 files.
  timeoutSeconds: 60 * 60,
});

/** One video at a time across all workers (ADR-0011). */
export const mediaVideoJob = defineJob({
  name: "media-video",
  schema: MediaJobSchema,
  exclusive: true,
});

export const JOB_BY_MEDIA_TYPE: Record<MediaType, JobDefinition<MediaJobData>> = {
  image: mediaImageJob,
  spin: mediaImageJob,
  video: mediaVideoJob,
};
