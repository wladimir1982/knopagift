// The jobs finalize queues. Their handlers come with the pipelines (images and 360° sets: #74,
// videos: #75); until then the jobs wait in the queue.
import type { MediaType } from "@knopagift/contracts";
import { z } from "zod";
import { defineJob, type JobDefinition } from "../jobs/job-definition";

const MediaJobSchema = z.object({ mediaId: z.uuid() });
export type MediaJobData = z.infer<typeof MediaJobSchema>;

/** Photos and the frames of 360° sets. */
export const mediaImageJob = defineJob({ name: "media-image", schema: MediaJobSchema });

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
