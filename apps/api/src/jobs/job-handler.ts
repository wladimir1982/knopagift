import { z } from "zod";
import type { JobDefinition } from "./job-definition";

export interface JobContext {
  id: string;
  /** 1 for the first attempt. */
  attempt: number;
  /**
   * Aborted when the attempt no longer counts: it timed out, or the worker is shutting down and its
   * time limit has passed. Pass it on and stop working: the job may already be running again.
   */
  signal: AbortSignal;
}

/** Why a job failed for good. `code` is stable, for programs; `message` is for logs. */
export interface JobFailure {
  code: string;
  message: string;
}

/**
 * Runs the jobs of one queue in the worker. Both methods may run more than once for the same job
 * (a worker can die after the work and before recording it), so they must be safe to repeat.
 */
export interface JobHandler<T extends object = object> {
  readonly job: JobDefinition<T>;
  /** Resolves when the job is done; a rejection is retried, except for PermanentJobError. */
  run(data: T, context: JobContext): Promise<void>;
  /**
   * Called once the job has failed for good: out of attempts (a crashed worker or a timeout
   * included) or a PermanentJobError. It is itself retried, for about
   * two weeks.
   */
  onPermanentFailure?(data: T, failure: JobFailure): Promise<void>;
}

/** Throw it when another attempt cannot help, such as for an unsupported file. */
export class PermanentJobError extends Error {
  override readonly name = "PermanentJobError";

  constructor(
    readonly code: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** Codes of failures that are not a PermanentJobError of the handler. */
export const JOB_FAILURE_CODES = {
  /** The last attempt threw something else. */
  unexpected: "unexpected_error",
  /** The last attempt was cut off: it timed out, or its worker died or shut down. */
  interrupted: "interrupted",
  /** The data does not match the job's schema. */
  invalidData: "invalid_data",
} as const;

export function toJobFailure(error: unknown): JobFailure {
  const message = error instanceof Error ? error.message : String(error);
  return {
    code: error instanceof PermanentJobError ? error.code : JOB_FAILURE_CODES.unexpected,
    // PostgreSQL cannot store NUL in jsonb, and messages may quote a file's content.
    message: message.replaceAll("\0", ""),
  };
}

const recordedFailure = z.object({
  jobFailure: z.object({ code: z.string(), message: z.string() }),
});

/**
 * What is stored on a failed job. Wrapped, because pg-boss stores its own errors in the same place
 * and those of PostgreSQL and Node.js have a `code` and a `message` too.
 */
export function recordJobFailure(failure: JobFailure): z.infer<typeof recordedFailure> {
  return { jobFailure: failure };
}

/**
 * Reads the failure recorded on a job. Attempts that end in our own code use recordJobFailure();
 * anything else was written by pg-boss itself, about an attempt that never got to report.
 */
export function readJobFailure(output: unknown): JobFailure {
  const recorded = recordedFailure.safeParse(output);
  if (recorded.success) return recorded.data.jobFailure;
  return {
    code: JOB_FAILURE_CODES.interrupted,
    message: "The attempt timed out, or its worker stopped before finishing it",
  };
}
