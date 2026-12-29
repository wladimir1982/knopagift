// What a background job is: its name, its data and how it is retried. The code that enqueues a job
// and the worker that runs it share the definition; the work itself is a JobHandler.
import type { z } from "zod";

export interface JobSchedule {
  /** A cron expression, such as `0 3 * * *`; an optional sixth field in front is seconds. */
  cron: string;
  /** IANA time zone of the expression. */
  timeZone: string;
}

export interface JobDefinition<T extends object = object> {
  /** The queue's name, such as `media-image`. Renaming it leaves queued jobs behind. */
  name: string;
  /** Checked when a job is enqueued and again before it runs. */
  schema: z.ZodType<T>;
  /**
   * Run one job of this queue at a time, across every worker process. Without it, each worker runs
   * up to WORKER_CONCURRENCY jobs of the queue at once. Cannot be changed once the queue exists.
   */
  exclusive: boolean;
  /** Attempts after the first one. */
  retryLimit: number;
  /** Base of the exponential back-off: roughly this, then twice as long each time, plus jitter. */
  retryDelaySeconds: number;
  retryDelayMaxSeconds: number;
  /** An attempt that runs longer is aborted and counts as failed. */
  timeoutSeconds: number;
  /** Enqueued by the workers themselves; its data is `{}`. A run missed while down is made up once. */
  schedule?: JobSchedule;
}

export type JobOptions<T extends object> = Pick<JobDefinition<T>, "name" | "schema"> &
  Partial<JobDefinition<T>>;

export function defineJob<T extends object>(options: JobOptions<T>): JobDefinition<T> {
  const job: JobDefinition<T> = {
    exclusive: false,
    retryLimit: 5,
    retryDelaySeconds: 30,
    retryDelayMaxSeconds: 60 * 60,
    timeoutSeconds: 15 * 60,
    ...options,
  };
  if (job.schedule && !job.schema.safeParse({}).success) {
    throw new Error(`Scheduled job "${job.name}" must accept {} as its data`);
  }
  return job;
}

/** The dead letter queue: jobs that failed for good wait here for the permanent-failure hook. */
export function failedQueueName(job: Pick<JobDefinition, "name">): string {
  return `${job.name}.failed`;
}
