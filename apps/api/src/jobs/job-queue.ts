import { Inject, Injectable, Logger, type BeforeApplicationShutdown } from "@nestjs/common";
import { sql } from "drizzle-orm";
import type { Pool } from "pg";
import { fromDrizzle, type PgBoss } from "pg-boss";
import { PG_POOL, type Transaction } from "../db/database.tokens";
import { createJobClient, ensureJobQueue } from "./job-client";
import type { JobDefinition } from "./job-definition";

/** Enqueues background jobs; the worker process runs them (src/worker.ts). */
@Injectable()
export class JobQueue implements BeforeApplicationShutdown {
  private readonly logger = new Logger(JobQueue.name);
  private client?: Promise<PgBoss>;
  private readonly queues = new Map<string, Promise<void>>();

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /**
   * Enqueues a job and returns its id. With the caller's transaction, the job exists only if that
   * transaction commits, and no worker sees it before.
   * The first job of a queue after a start also takes a second connection from the pool, to set the
   * queue up: call prepare() before a transaction that holds locks other requests wait for.
   */
  async enqueue<T extends object>(
    job: JobDefinition<T>,
    data: T,
    options: { tx?: Transaction } = {},
  ): Promise<string> {
    const payload = job.schema.parse(data);
    const boss = await this.prepare(job);
    const id = await boss.send(
      job.name,
      payload,
      options.tx ? { db: fromDrizzle(options.tx, sql) } : {},
    );
    if (id === null) throw new Error(`Job "${job.name}" was not enqueued`);
    return id;
  }

  /** Sets the job's queue up, once per process, so that enqueue() needs no connection of its own. */
  async prepare(job: JobDefinition): Promise<PgBoss> {
    const boss = await this.connect();
    await this.ensureQueue(boss, job);
    return boss;
  }

  async beforeApplicationShutdown(): Promise<void> {
    const boss = await this.client?.catch(() => undefined);
    await boss?.stop({ graceful: false });
  }

  /** On the first job, not at start-up: the API must start without a database (ADR-0005, rule 8). */
  private connect(): Promise<PgBoss> {
    this.client ??= createJobClient(this.pool, this.logger, { supervise: false, schedule: false })
      .start()
      .catch((error: unknown) => {
        this.client = undefined;
        throw error;
      });
    return this.client;
  }

  private ensureQueue(boss: PgBoss, job: JobDefinition): Promise<void> {
    let ready = this.queues.get(job.name);
    if (!ready) {
      ready = ensureJobQueue(boss, job).catch((error: unknown) => {
        this.queues.delete(job.name);
        throw error;
      });
      this.queues.set(job.name, ready);
    }
    return ready;
  }
}
