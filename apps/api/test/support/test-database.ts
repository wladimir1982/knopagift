// A fresh, empty PostgreSQL database per test file (ADR-0005, rule 6: real PostgreSQL 18, no
// mocks), so migrations start from zero, files can run in parallel and local data is safe.
// Locally: pnpm db:up, then pnpm test:integration. DATABASE_URL comes from the environment,
// apps/api/.env or the local default (src/config.ts).
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { Client } from "pg";
import { loadDatabaseUrl } from "../../src/config";
import { runMigrations } from "../../src/db/migrations";

const ENV_FILE = join(__dirname, "..", "..", ".env");
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

export interface TestDatabase {
  /** Connection string of the test database. */
  url: string;
  /** Drops the database, closing any connection still open after a few seconds. */
  drop(): Promise<void>;
}

export async function withClient<T>(url: string, use: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await use(client);
  } finally {
    await client.end();
  }
}

/** Creates an empty database on the DATABASE_URL server; with `migrate`, applies every migration. */
export async function createTestDatabase(options: { migrate: boolean }): Promise<TestDatabase> {
  const serverUrl = loadDatabaseUrl();
  // The name is generated here, never from input, so it can be quoted into SQL directly.
  const name = `knopagift_test_${randomBytes(6).toString("hex")}`;
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;

  await withClient(serverUrl, (client) => client.query(`CREATE DATABASE "${name}"`));
  if (options.migrate) await runMigrations(url.href);

  return {
    url: url.href,
    drop: async () => {
      await withClient(serverUrl, async (client) => {
        await waitForDisconnects(client, name);
        await client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      });
    },
  };
}

/**
 * `pool.end()` resolves before its connections are closed. Dropping the database by force at that
 * moment terminates them, and the test run fails with an uncaught error although every test passed.
 */
async function waitForDisconnects(client: Client, database: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const { rowCount } = await client.query("SELECT 1 FROM pg_stat_activity WHERE datname = $1", [
      database,
    ]);
    if (!rowCount) return;
    await setTimeout(20);
  }
}
