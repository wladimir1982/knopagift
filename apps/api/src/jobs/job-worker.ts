import { Inject, Injectable, Logger, type BeforeApplicationShutdown } from "@nestjs/common";
import type { Pool } from "pg";
import type { JobResult, JobWithMetadata, PgBoss } from "pg-boss";
import { PG_POOL } from "../db/database.tokens";
import { createJobClient, ensureJobQueue } from "./job-client";
import { failedQueueName } from "./job-definition";
import {
  JOB_FAILURE_CODES,
  PermanentJobError,
  readJobFailure,
  recordJobFailure,
  toJobFailure,
  type JobHandler,
} from "./job-handler";

export const JOB_HANDLERS = Symbol("JOB_HANDLERS");
export const JOB_WORKER_OPTIONS = Symbol("JOB_WORKER_OPTIONS");

export interface JobWorkerOptions {
  /** Jobs of one queue this process runs at once; an exclusive queue always runs one. */
  concurrency: number;
  /** How long a shutdown waits for running jobs. The ones still running then are retried later. */
  shutdownTimeoutSeconds: number;
  /** How often to look for new jobs. Tests lower both intervals. */
  pollingIntervalSeconds?: number;
  cronMonitorIntervalSeconds?: number;
}

const DEFAULT_POLLING_INTERVAL_SECONDS = 2;

/** Runs queued and scheduled jobs. Any number of worker processes can share the queues. */
@Injectable()
export class JobWorker implements BeforeApplicationShutdown {
  private readonly logger = new Logger(JobWorker.name);
  private readonly boss: PgBoss;
  private stopping = false;

  constructor(
    @Inject(PG_POOL) pool: Pool,
    @Inject(JOB_HANDLERS) private readonly handlers: JobHandler[],
    @Inject(JOB_WORKER_OPTIONS) private readonly options: JobWorkerOptions,
  ) {
    const names = handlers.map(({ job }) => job.name);
    const duplicate = names.find((name, index) => names.indexOf(name) !== index);
    if (duplicate) throw new Error(`Two handlers for job "${duplicate}"`);

    this.boss = createJobClient(pool, this.logger, {
      supervise: true,
      schedule: true,
      cronMonitorIntervalSeconds: options.cronMonitorIntervalSeconds ?? 30,
    });
  }

  /**
   * Starts taking jobs. Until the database is up and migrated it keeps trying, so the worker can be
   * started before `pnpm db:up` and `pnpm db:migrate`.
   */
  async start(): Promise<void> {
    try {
      await this.boss.start({ attempts: Number.MAX_SAFE_INTEGER });
      for (const { job } of this.handlers) await ensureJobQueue(this.boss, job);
      await this.syncSchedules();
      for (const handler of this.handlers) await this.work(handler);
    } catch (error) {
      // A shutdown during start-up ends the wait for the database with its last error.
      if (this.stopping) return;
      throw error;
    }
    const names = this.handlers.map(({ job }) => job.name).join(", ");
    this.logger.log(`Worker started; jobs: ${names || "none registered yet"}`);
  }

  /** Before the pool closes (onApplicationShutdown): running jobs still need it. */
  async beforeApplicationShutdown(): Promise<void> {
    this.stopping = true;
    this.logger.log("Worker stopping: no new jobs, waiting for the running ones");
    await this.boss.stop({ graceful: true, timeout: this.options.shutdownTimeoutSeconds * 1000 });
    this.logger.log("Worker stopped");
  }

  /** Stores the schedules of this version and removes those of jobs that are gone from the code. */
  private async syncSchedules(): Promise<void> {
    const scheduled = new Set<string>();
    for (const { job } of this.handlers) {
      if (!job.schedule) continue;
      scheduled.add(job.name);
      await this.boss.schedule(
        job.name,
        job.schedule.cron,
        {},
        // "second" only matters to expressions with a seconds field, which it makes exact.
        { tz: job.schedule.timeZone, missed: "once", precision: "second" },
      );
    }
    for (const { name, key } of await this.boss.getSchedules()) {
      if (!scheduled.has(name)) await this.boss.unschedule(name, key);
    }
  }

  private async work(handler: JobHandler): Promise<void> {
    const pollingIntervalSeconds =
      this.options.pollingIntervalSeconds ?? DEFAULT_POLLING_INTERVAL_SECONDS;
    await this.boss.work(
      handler.job.name,
      {
        includeMetadata: true,
        perJobResults: true,
        pollingIntervalSeconds,
        localConcurrency: handler.job.exclusive ? 1 : this.options.concurrency,
      },
      (jobs: JobWithMetadata[]) => Promise.all(jobs.map((job) => this.runJob(handler, job))),
    );
    await this.boss.work(
      failedQueueName(handler.job),
      { includeMetadata: true, pollingIntervalSeconds },
      async (jobs: JobWithMetadata[]) => {
        for (const job of jobs) await this.reportFailure(handler, job);
      },
    );
  }

  private async runJob(handler: JobHandler, job: JobWithMetadata): Promise<JobResult> {
    const attempt = job.retryCount + 1;
    const label = `${job.name} ${job.id}, attempt ${attempt} of ${job.retryLimit + 1}`;
    try {
      const data = handler.job.schema.safeParse(job.data);
      if (!data.success) {
        throw new PermanentJobError(JOB_FAILURE_CODES.invalidData, data.error.message);
      }
      await handler.run(data.data, { id: job.id, attempt, signal: job.signal });
      return { id: job.id, status: "completed" };
    } catch (error) {
      const failure = toJobFailure(error);
      this.logger.warn(`Job failed (${label}): ${failure.code}: ${failure.message}`);
      return {
        id: job.id,
        status: error instanceof PermanentJobError ? "deadletter" : "failed",
        output: recordJobFailure(failure),
      };
    }
  }

  /** Runs for a job in the dead letter queue; a rejection retries it with that queue's back-off. */
  private async reportFailure(handler: JobHandler, job: JobWithMetadata): Promise<void> {
    const failure = readJobFailure(job.sourceOutput);
    const label = `${handler.job.name} ${job.sourceId}`;
    this.logger.error(`Job failed for good (${label}): ${failure.code}: ${failure.message}`);
    const data = handler.job.schema.safeParse(job.data);
    if (!data.success) return; // The hook could not tell what failed either; the log has it.
    try {
      await handler.onPermanentFailure?.(data.data, failure);
    } catch (error) {
      const next =
        job.retryCount < job.retryLimit ? "will be retried" : "GIVEN UP, handle it by hand";
      this.logger.error(
        `Permanent-failure hook failed (${label}), ${next}: ${toJobFailure(error).message}`,
      );
      throw error;
    }
  }
}
