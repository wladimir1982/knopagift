// Applies pending migrations from apps/api/drizzle/: `pnpm db:migrate`, or `node dist/db/migrate.js`
// as a deploy step before the new API version starts (ADR-0005, rule 4). The API never migrates on
// start-up. Run it once per deploy, not from several processes at the same time, with
// NODE_ENV=production: outside production a missing DATABASE_URL means the local database.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadDatabaseUrl } from "../config";
import { MIGRATIONS_FOLDER, runMigrations } from "./migrations";

// apps/api/.env, resolved from dist/db/ so it does not depend on the working directory.
const ENV_FILE = join(__dirname, "..", "..", ".env");

async function main(): Promise<void> {
  // Local development reads apps/api/.env; in CI and production variables come from the environment.
  if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

  await runMigrations(loadDatabaseUrl());
  console.log(`Migrations from ${MIGRATIONS_FOLDER} are applied.`);
}

main().catch((error: unknown) => {
  console.error("Migration failed:", error);
  process.exit(1);
});
