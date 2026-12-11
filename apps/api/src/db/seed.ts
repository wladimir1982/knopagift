// Fills a local database with placeholder catalog data: `pnpm db:seed` (or `pnpm db:seed -- --reset`
// to replace what is there). Never with NODE_ENV=production; --reset only against localhost.
// Run `pnpm db:migrate` first.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";
import { loadDatabaseUrl } from "../config";
import { createDatabase } from "./database";
import { assertSeedAllowed, parseSeedArguments, seedCatalog } from "./seeding";

// apps/api/.env, resolved from dist/db/ so it does not depend on the working directory.
const ENV_FILE = join(__dirname, "..", "..", ".env");

async function main(): Promise<void> {
  if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

  const options = parseSeedArguments(process.argv.slice(2));
  const databaseUrl = loadDatabaseUrl();
  assertSeedAllowed(options, databaseUrl);

  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    const summary = await seedCatalog(createDatabase(pool), options);
    console.log(
      `Seeded ${summary.categories} categories, ${summary.collections} collection, ` +
        `${summary.products} products and ${summary.variants} variants.`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error("Seed failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
