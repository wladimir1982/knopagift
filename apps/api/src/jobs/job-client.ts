import type { Logger } from "@nestjs/common";
import type { Pool } from "pg";
import { PgBoss, type ConstructorOptions, type Queue } from "pg-boss";
import { z } from "zod";
import { failedQueueName, type JobDefinition } from "./job-definition";
import { JOB_SCHEMA } from "./job-schema";

/** A worker that stops reporting for this long is taken for dead, and its jobs are retried. */
const HEARTBEAT_SECONDS = 60;

const startRetry = z.object({ type: z.literal("start_retry"), error: z.string() });

/** Attempts of the permanent-failure hook: an hour apart after the first few, so about two weeks. */
const FAILURE_HOOK_RETRY_LIMIT = 14 * 24;

/**
 * A pg-boss instance over the application's own pool, which it never closes. It never creates or
 * changes tables: that is `pnpm db:migrate` (ADR-0005, rule 4).
 */
export function createJobClient(
  pool: Pool,
  logger: Logger,
  options: Pick<ConstructorOptions, "supervise" | "schedule" | "cronMonitorIntervalSeconds">,
): PgBoss {
  const boss = new PgBoss({
    ...options,
    db: { executeSql: (text, values) => pool.query(text, values) },
    schema: JOB_SCHEMA,
    migrate: false,
    registerInstance: false,
  });
  // Without a listener an "error" event would end the process. pg-boss itself carries on.
  boss.on("error", (error) => logger.error(`Job queue: ${error.message}`));
  boss.on("warning", ({ message, data }) => {
    // Only a worker's first failed attempt to start is reported; it goes on trying silently.
    const waiting = startRetry.safeParse(data);
    logger.warn(
      waiting.success
        ? `Waiting for the database (pnpm db:up, pnpm db:migrate): ${waiting.data.error}`
        : `Job queue: ${message}`,
    );
  });
  return boss;
}

/** Creates the job's queue and its dead letter queue, or brings their settings up to date. */
export async function ensureJobQueue(boss: PgBoss, job: JobDefinition): Promise<void> {
  const failedQueue = failedQueueName(job);
  await ensureQueue(boss, {
    name: failedQueue,
    policy: "standard",
    retryLimit: FAILURE_HOOK_RETRY_LIMIT,
    retryDelay: 30,
    retryBackoff: true,
    retryDelayMax: 60 * 60,
    heartbeatSeconds: HEARTBEAT_SECONDS,
  });
  await ensureQueue(boss, {
    name: job.name,
    // "singleton": at most one active job in the whole database, any number waiting.
    policy: job.exclusive ? "singleton" : "standard",
    retryLimit: job.retryLimit,
    retryDelay: job.retryDelaySeconds,
    retryBackoff: true,
    retryDelayMax: job.retryDelayMaxSeconds,
    expireInSeconds: job.timeoutSeconds,
    heartbeatSeconds: HEARTBEAT_SECONDS,
    deadLetter: failedQueue,
  });
}

async function ensureQueue(boss: PgBoss, { name, policy, ...settings }: Queue): Promise<void> {
  // Does nothing when the queue exists.
  await boss.createQueue(name, { policy, ...settings });
  const queue = await boss.getQueue(name);
  if (queue?.policy !== policy) {
    throw new Error(
      `Job queue "${name}" exists with policy "${queue?.policy}", not "${policy}". ` +
        "The policy of a queue cannot change: give the job a new name",
    );
  }
  await boss.updateQueue(name, settings);
}
