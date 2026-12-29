// The tables of the job queue (pg-boss): the `pgboss` schema, which Drizzle does not know about.
import { setTimeout } from "node:timers/promises";
import { PgBoss } from "pg-boss";

export const JOB_SCHEMA = "pgboss";

/** Building an index on a large job table may take a while; more than this means it is stuck. */
const INDEX_BUILD_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Creates the queue's tables, or upgrades them after a pg-boss update. Part of `pnpm db:migrate`;
 * the API and the worker start with `migrate: false` and never do this (ADR-0005, rule 4).
 */
export async function migrateJobSchema(databaseUrl: string): Promise<void> {
  const boss = new PgBoss({
    connectionString: databaseUrl,
    schema: JOB_SCHEMA,
    max: 2,
    migrate: true,
    supervise: false,
    schedule: false,
    registerInstance: false,
  });
  let failure: Error | undefined;
  boss.on("error", (error) => {
    failure ??= error;
  });

  try {
    await boss.start();
    // An upgrade may leave index builds to a background task that runs only in an instance with
    // `migrate: true`, which is this one: stopping now would leave them unbuilt.
    const deadline = Date.now() + INDEX_BUILD_TIMEOUT_MS;
    for (;;) {
      const statuses = await boss.getBamStatus();
      if (failure) throw failure;
      if (statuses.some(({ status }) => status === "failed")) {
        throw new Error("A background migration of the job queue failed; run the migration again");
      }
      if (statuses.every(({ status }) => status === "completed")) return;
      if (Date.now() > deadline) throw new Error("Migrating the job queue took too long");
      await setTimeout(250);
    }
  } finally {
    await boss.stop({ graceful: false });
  }
}
