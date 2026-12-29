// Workers with test jobs, on a real database.
import { randomUUID } from "node:crypto";
import type { INestApplicationContext, Type } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { z } from "zod";
import { defineJob, type JobDefinition, type JobOptions } from "../../src/jobs/job-definition";
import type { JobContext, JobFailure, JobHandler } from "../../src/jobs/job-handler";
import { JobWorker } from "../../src/jobs/job-worker";
import { loadWorkerConfig } from "../../src/worker.config";
import { WorkerModule } from "../../src/worker.module";
import { withClient } from "./test-database";

const schema = z.object({ value: z.number() });
export type TestJobData = z.infer<typeof schema>;

/** For vi.waitFor(). */
export const WAIT = { timeout: 20_000, interval: 50 };

const running: INestApplicationContext[] = [];

/** Every test has its own queues, so tests never see each other's jobs. */
export function testJob(
  options: Partial<JobOptions<TestJobData>> = {},
): JobDefinition<TestJobData> {
  return defineJob({ name: `test-${randomUUID()}`, schema, retryDelaySeconds: 1, ...options });
}

export function handlerFor(
  job: JobDefinition<TestJobData>,
  run: (data: TestJobData, context: JobContext) => Promise<void>,
  onPermanentFailure?: (data: TestJobData, failure: JobFailure) => Promise<void>,
): Type<JobHandler> {
  class TestHandler implements JobHandler<TestJobData> {
    readonly job = job;
    readonly run = run;
    readonly onPermanentFailure = onPermanentFailure;
  }
  return TestHandler;
}

export async function startWorker(
  databaseUrl: string,
  handlers: Type<JobHandler>[],
  options: { shutdownTimeoutSeconds?: number; concurrency?: number } = {},
  env: NodeJS.ProcessEnv = {},
): Promise<INestApplicationContext> {
  const config = loadWorkerConfig({ NODE_ENV: "test", DATABASE_URL: databaseUrl, ...env });
  const moduleRef = await Test.createTestingModule({
    imports: [
      WorkerModule.forRoot({
        handlers,
        config: {
          ...config,
          jobs: {
            ...config.jobs,
            ...options,
            pollingIntervalSeconds: 0.5,
            cronMonitorIntervalSeconds: 1,
          },
        },
      }),
    ],
  }).compile();
  moduleRef.useLogger(false);
  await moduleRef.init();
  running.push(moduleRef);
  await moduleRef.get(JobWorker).start();
  return moduleRef;
}

export async function stopWorker(app: INestApplicationContext): Promise<void> {
  running.splice(running.indexOf(app), 1);
  await app.close();
}

/** For afterEach(). */
export async function stopAllWorkers(): Promise<void> {
  await Promise.all(running.splice(0).map((app) => app.close()));
}

export async function jobState(databaseUrl: string, id: string): Promise<string | undefined> {
  return withClient(databaseUrl, async (client) => {
    const result = await client.query<{ state: string }>(
      "select state from pgboss.job where id = $1",
      [id],
    );
    return result.rows[0]?.state;
  });
}
