import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { migrateJobSchema } from "../jobs/job-schema";

/**
 * apps/api/drizzle/, resolved from this file (src/db/ in tests, dist/db/ when built), never from
 * the working directory. A deploy (E6) must therefore ship drizzle/ next to dist/.
 */
export const MIGRATIONS_FOLDER = join(__dirname, "..", "..", "drizzle");

/**
 * Applies every migration the database does not have yet, in one transaction (ADR-0005, rule 4),
 * then creates or upgrades the tables of the job queue, which pg-boss manages itself.
 * Uses its own short-lived connection, without the API pool's short timeouts: a migration may run
 * for a while. Never called by the API itself.
 */
export async function runMigrations(databaseUrl: string): Promise<void> {
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    await migrate(drizzle({ client: pool }), { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    await pool.end();
  }
  await migrateJobSchema(databaseUrl);
}
