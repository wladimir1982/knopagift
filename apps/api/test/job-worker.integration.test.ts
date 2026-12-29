// Several workers, exclusive jobs, shutdown and schedules on real PostgreSQL.
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Type } from "@nestjs/common";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { defineJob, type JobDefinition } from "../src/jobs/job-definition";
import type { JobHandler } from "../src/jobs/job-handler";
import { JobQueue } from "../src/jobs/job-queue";
import {
  handlerFor,
  jobState,
  startWorker,
  stopAllWorkers,
  stopWorker,
  testJob,
  WAIT,
  type TestJobData,
} from "./support/job-helpers";
import { createTestDatabase, withClient, type TestDatabase } from "./support/test-database";

describe("job worker (integration)", () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await createTestDatabase({ migrate: true });
  });

  afterEach(stopAllWorkers);

  afterAll(async () => {
    await database.drop();
  });

  it("never gives one job to two workers", async () => {
    const job = testJob();
    const runs: { worker: string; value: number }[] = [];
    const handler = (worker: string): Type<JobHandler> =>
      handlerFor(job, async ({ value }) => {
        runs.push({ worker, value });
        await sleep(100);
      });
    const [first] = await Promise.all([
      startWorker(database.url, [handler("first")]),
      startWorker(database.url, [handler("second")]),
    ]);

    const values = Array.from({ length: 20 }, (_, value) => value);
    await Promise.all(values.map((value) => first.get(JobQueue).enqueue(job, { value })));

    await vi.waitFor(() => expect(runs.length).toBeGreaterThanOrEqual(values.length), WAIT);
    await sleep(1_000);
    expect(runs.map(({ value }) => value).sort((a, b) => a - b)).toEqual(values);
    expect(new Set(runs.map(({ worker }) => worker))).toEqual(new Set(["first", "second"]));
  });

  it("runs an exclusive job one at a time across workers", async () => {
    const job = testJob({ exclusive: true });
    let active = 0;
    let mostActive = 0;
    let done = 0;
    const handler = handlerFor(job, async () => {
      active += 1;
      mostActive = Math.max(mostActive, active);
      await sleep(300);
      active -= 1;
      done += 1;
    });
    const [first] = await Promise.all([
      startWorker(database.url, [handler], { concurrency: 4 }),
      startWorker(database.url, [handler], { concurrency: 4 }),
    ]);

    await Promise.all([1, 2, 3, 4, 5].map((value) => first.get(JobQueue).enqueue(job, { value })));

    await vi.waitFor(() => expect(done).toBe(5), WAIT);
    expect(mostActive).toBe(1);
  });

  it("lets a running job finish on shutdown and takes no new one", async () => {
    const job = testJob({ exclusive: true });
    const finished: number[] = [];
    const started = vi.fn();
    const app = await startWorker(database.url, [
      handlerFor(job, async ({ value }) => {
        started();
        await sleep(1_500);
        finished.push(value);
      }),
    ]);
    const running = await app.get(JobQueue).enqueue(job, { value: 1 });
    await vi.waitFor(() => expect(started).toHaveBeenCalled(), WAIT);
    const waiting = await app.get(JobQueue).enqueue(job, { value: 2 });

    await stopWorker(app);

    expect(finished).toEqual([1]);
    expect(await jobState(database.url, running)).toBe("completed");
    expect(await jobState(database.url, waiting)).toBe("created");
  });

  it("aborts a job that outlives the shutdown limit and leaves it for a retry", async () => {
    const job = testJob();
    let signal: AbortSignal | undefined;
    const app = await startWorker(
      database.url,
      [
        handlerFor(job, async (_data, context) => {
          signal = context.signal;
          await sleep(60_000, undefined, { signal: context.signal });
        }),
      ],
      { shutdownTimeoutSeconds: 1 },
    );
    const id = await app.get(JobQueue).enqueue(job, { value: 1 });
    await vi.waitFor(() => expect(signal).toBeDefined(), WAIT);

    await stopWorker(app);

    expect(signal?.aborted).toBe(true);
    expect(await jobState(database.url, id)).toBe("retry");
  });

  it("reports a job whose last attempt was cut off as interrupted", async () => {
    const job = testJob({ retryLimit: 0 });
    const started = vi.fn();
    const first = await startWorker(
      database.url,
      [
        handlerFor(job, async (_data, { signal }) => {
          started();
          await sleep(60_000, undefined, { signal });
        }),
      ],
      { shutdownTimeoutSeconds: 1 },
    );
    await first.get(JobQueue).enqueue(job, { value: 3 });
    await vi.waitFor(() => expect(started).toHaveBeenCalled(), WAIT);
    await stopWorker(first);

    const onPermanentFailure = vi.fn(() => Promise.resolve());
    await startWorker(database.url, [handlerFor(job, () => Promise.resolve(), onPermanentFailure)]);

    await vi.waitFor(() => expect(onPermanentFailure).toHaveBeenCalled(), WAIT);
    expect(onPermanentFailure).toHaveBeenCalledWith(
      { value: 3 },
      expect.objectContaining({ code: "interrupted" }),
    );
  });

  it("runs a scheduled job, and forgets the schedule once the job is gone from the code", async () => {
    const run = vi.fn(() => Promise.resolve());
    const job = defineJob({
      name: `test-${randomUUID()}`,
      schema: z.object({}),
      schedule: { cron: "* * * * * *", timeZone: "Europe/Warsaw" },
    });
    const app = await startWorker(database.url, [
      handlerFor(job as unknown as JobDefinition<TestJobData>, run),
    ]);
    await vi.waitFor(() => expect(run).toHaveBeenCalled(), WAIT);
    await stopWorker(app);

    const countSchedules = () =>
      withClient(database.url, async (client) => {
        const result = await client.query("select 1 from pgboss.schedule where name = $1", [
          job.name,
        ]);
        return result.rowCount;
      });
    expect(await countSchedules()).toBe(1);
    await startWorker(database.url, []);
    expect(await countSchedules()).toBe(0);
  });
});
