# Background jobs

Slow work (images, video, clean-up) runs in a **worker**: a second process built from `apps/api`, without HTTP ([ADR-0011](adr/0011-images-and-video.md)). The API only enqueues jobs. The queue is [pg-boss](https://pgboss.io/) in our own PostgreSQL.

| Command                    | What it does                                                    |
| -------------------------- | --------------------------------------------------------------- |
| `pnpm dev`                 | Runs the worker next to the API and restarts both on a change   |
| `pnpm --filter api worker` | Runs the built worker alone (`node dist/worker.js`, production) |
| `pnpm db:migrate`          | Also creates or upgrades the queue's tables (schema `pgboss`)   |

The API and the worker never create or change the queue's tables. A worker started before the database is up or migrated waits for it.

## Adding a job

1. **Define it** with `defineJob()` (`src/jobs/job-definition.ts`): a name, a Zod schema of its data, and where the defaults do not fit, retries, timeout, `exclusive` and `schedule`. Keep the data small: ids, not content.
2. **Write a handler**, an injectable class that implements `JobHandler` (`src/jobs/job-handler.ts`), and add it to `HANDLERS` in `src/worker.module.ts`.
3. **Enqueue it** with `JobQueue.enqueue(job, data, { tx })`. With the transaction that changes the data, the job exists only if that change is committed.

## Rules for handlers

- **Safe to repeat.** A job runs at least once: a worker can die after the work and before recording it. The same holds for `onPermanentFailure`.
- **Obey `signal`.** It is aborted when the attempt times out or the worker shuts down. After that the job may already be running elsewhere, so pass the signal on and stop. An `exclusive` job that ignores it can overlap with its own retry.
- **Do not block the event loop** for long: the worker reports that it is alive every 30 seconds, and after a minute of silence its jobs are given to another one.

## Failures

A rejected `run()` is retried with exponential back-off and jitter: by default 5 more attempts, the first after 30–60 seconds, each delay about twice the previous one, an hour at most. A `PermanentJobError` is not retried.

When a job fails for good, `onPermanentFailure(data, { code, message })` is called, also when the last attempt was cut off by a crash, a timeout or a shutdown. The failed job waits in the queue `<name>.failed`, so the hook is itself retried if it fails: hourly after the first few attempts, for about two weeks. Then the worker logs that it gave up. `code` is stable:

| Code                                | Meaning                                             |
| ----------------------------------- | --------------------------------------------------- |
| the code of the `PermanentJobError` | The handler decided that another attempt is useless |
| `unexpected_error`                  | The last attempt threw something else               |
| `interrupted`                       | The last attempt timed out or its worker stopped    |
| `invalid_data`                      | The data does not match the schema; no hook call    |

## Concurrency, schedules, shutdown

- Each worker runs up to `WORKER_CONCURRENCY` jobs **of each queue** at once. An `exclusive` job runs one at a time across all workers, enforced by the database. This cannot be changed for an existing queue: give the job a new name.
- A job with a `schedule` is enqueued by the workers, once per occurrence however many there are. Runs missed while no worker was up are made up by one run. Removing the job from the code removes its schedule when the next worker starts.
- On `SIGTERM` or `SIGINT` the worker takes no new jobs and waits up to `WORKER_SHUTDOWN_TIMEOUT_SECONDS` for the running ones. The rest are aborted and retried, which uses up one attempt. The host must allow more time than that before it kills the process (`docker stop` allows 10 seconds by default).
