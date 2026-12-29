// Enqueue, run, retry and fail jobs on real PostgreSQL. Several workers: job-worker.integration.test.ts.
import { setTimeout as sleep } from "node:timers/promises";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { DATABASE, type Database } from "../src/db/database.tokens";
import { failedQueueName } from "../src/jobs/job-definition";
import { PermanentJobError } from "../src/jobs/job-handler";
import { JobQueue } from "../src/jobs/job-queue";
import {
  handlerFor,
  jobState,
  startWorker,
  stopAllWorkers,
  testJob,
  WAIT,
  type TestJobData,
} from "./support/job-helpers";
import { createTestDatabase, withClient, type TestDatabase } from "./support/test-database";

describe("job queue (integration)", () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await createTestDatabase({ migrate: true });
  });

  afterEach(stopAllWorkers);

  afterAll(async () => {
    await database.drop();
  });

  it("runs an enqueued job once and marks it completed", async () => {
    const job = testJob();
    const run = vi.fn(() => Promise.resolve());
    const app = await startWorker(database.url, [handlerFor(job, run)]);

    const id = await app.get(JobQueue).enqueue(job, { value: 1 });

    await vi.waitFor(async () => expect(await jobState(database.url, id)).toBe("completed"), WAIT);
    expect(run).toHaveBeenCalledOnce();
    expect(run).toHaveBeenCalledWith({ value: 1 }, expect.objectContaining({ id, attempt: 1 }));
  });

  it("enqueues with the caller's transaction, and not at all when it rolls back", async () => {
    const job = testJob();
    const run = vi.fn((_data: TestJobData) => Promise.resolve());
    const app = await startWorker(database.url, [handlerFor(job, run)]);
    const db = app.get<Database>(DATABASE);
    const queue = app.get(JobQueue);

    await expect(
      db.transaction(async (tx) => {
        await queue.enqueue(job, { value: 1 }, { tx });
        throw new Error("rolled back");
      }),
    ).rejects.toThrow("rolled back");
    await db.transaction((tx) => queue.enqueue(job, { value: 2 }, { tx }));

    await vi.waitFor(() => expect(run).toHaveBeenCalled(), WAIT);
    await sleep(1_000);
    expect(run.mock.calls.map(([data]) => data)).toEqual([{ value: 2 }]);
  });

  it("refuses data that does not match the job's schema", async () => {
    const job = testJob();
    const app = await startWorker(database.url, []);
    await expect(
      app.get(JobQueue).enqueue(job, { value: "one" } as unknown as TestJobData),
    ).rejects.toThrow(z.ZodError);
  });

  it("retries a failed job with a growing delay", async () => {
    const job = testJob({ retryLimit: 3 });
    const startedAt: number[] = [];
    const attempts: number[] = [];
    const onPermanentFailure = vi.fn(() => Promise.resolve());
    const app = await startWorker(database.url, [
      handlerFor(
        job,
        (_data, { attempt }) => {
          startedAt.push(Date.now());
          attempts.push(attempt);
          return attempt < 3 ? Promise.reject(new Error("not yet")) : Promise.resolve();
        },
        onPermanentFailure,
      ),
    ]);

    const id = await app.get(JobQueue).enqueue(job, { value: 1 });

    await vi.waitFor(async () => expect(await jobState(database.url, id)).toBe("completed"), WAIT);
    expect(attempts).toEqual([1, 2, 3]);
    // Base 1 s: the first delay is 1–2 s and the second 2–4 s, with polling added on top.
    const [first = 0, second = 0, third = 0] = startedAt;
    expect(second - first).toBeGreaterThanOrEqual(900);
    expect(third - second).toBeGreaterThanOrEqual(1_900);
    expect(onPermanentFailure).not.toHaveBeenCalled();
  });

  it("calls the permanent-failure hook once the attempts run out", async () => {
    const job = testJob({ retryLimit: 1 });
    const run = vi.fn(() => Promise.reject(new Error("broken")));
    const onPermanentFailure = vi.fn(() => Promise.resolve());
    const app = await startWorker(database.url, [handlerFor(job, run, onPermanentFailure)]);

    const id = await app.get(JobQueue).enqueue(job, { value: 7 });

    await vi.waitFor(() => expect(onPermanentFailure).toHaveBeenCalled(), WAIT);
    expect(run).toHaveBeenCalledTimes(2);
    expect(await jobState(database.url, id)).toBe("failed");
    expect(onPermanentFailure).toHaveBeenCalledExactlyOnceWith(
      { value: 7 },
      { code: "unexpected_error", message: "broken" },
    );
  });

  it("retries a permanent-failure hook that fails", async () => {
    const job = testJob({ retryLimit: 0 });
    const onPermanentFailure = vi.fn(() => Promise.reject(new Error("hook broken")));
    const app = await startWorker(database.url, [
      handlerFor(job, () => Promise.reject(new Error("broken")), onPermanentFailure),
    ]);

    await app.get(JobQueue).enqueue(job, { value: 1 });

    await vi.waitFor(() => expect(onPermanentFailure).toHaveBeenCalled(), WAIT);
    await vi.waitFor(async () => {
      const states = await withClient(database.url, (client) =>
        client.query("select state from pgboss.job where name = $1", [failedQueueName(job)]),
      );
      expect(states.rows).toEqual([{ state: "retry" }]);
    }, WAIT);
  });

  it("does not retry a PermanentJobError and passes its code to the hook", async () => {
    const job = testJob();
    const run = vi.fn(() =>
      Promise.reject(new PermanentJobError("unsupported_file", "not a \0JPEG")),
    );
    const onPermanentFailure = vi.fn(() => Promise.resolve());
    const app = await startWorker(database.url, [handlerFor(job, run, onPermanentFailure)]);

    await app.get(JobQueue).enqueue(job, { value: 1 });

    await vi.waitFor(() => expect(onPermanentFailure).toHaveBeenCalled(), WAIT);
    expect(run).toHaveBeenCalledOnce();
    expect(onPermanentFailure).toHaveBeenCalledWith(
      { value: 1 },
      { code: "unsupported_file", message: "not a JPEG" },
    );
  });
});

describe("defineJob", () => {
  it("refuses a schedule for a job that needs data", () => {
    expect(() => testJob({ schedule: { cron: "0 3 * * *", timeZone: "UTC" } })).toThrow(
      /must accept \{\}/,
    );
  });
});
