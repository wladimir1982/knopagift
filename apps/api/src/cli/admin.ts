// Entry point of the admin CLI (see admin-cli.ts). Run `pnpm --filter api build` first, like the
// other scripts in dist/. The printed link is a credential: share it only with the admin it is for.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";
import { ZodError } from "zod";
import { AdminExistsError } from "../admin-auth/enrolment";
import { loadConfig } from "../config";
import { createDatabase } from "../db/database";
import { USAGE, UsageError, parseAdminCommand, runAdminCommand } from "./admin-cli";

// apps/api/.env, resolved from dist/cli/ so it does not depend on the working directory.
const ENV_FILE = join(__dirname, "..", "..", ".env");

async function main(): Promise<void> {
  if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

  const command = parseAdminCommand(process.argv.slice(2));
  const config = loadConfig();
  const [adminOrigin] = config.adminOrigins;
  if (!adminOrigin) throw new Error("ADMIN_ORIGIN lists no origin");

  const pool = new Pool({ connectionString: config.databaseUrl, max: 1 });
  try {
    const result = await runAdminCommand(createDatabase(pool), command, {
      adminOrigin,
      now: new Date(),
    });
    console.log(
      command.command === "create" ? `Created admin ${result.adminId}.` : "Issued a new link.",
    );
    console.log(`Enrolment link (one-time, until ${result.expiresAt.toISOString()}):`);
    console.log(result.link);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  if (error instanceof UsageError) {
    console.error(`${error.message}\n\n${USAGE}`);
  } else if (error instanceof ZodError) {
    console.error(`Invalid input: ${error.issues.map((issue) => issue.message).join("; ")}`);
  } else if (error instanceof AdminExistsError) {
    console.error(`${error.message}; use admin:enrol to issue a new link.`);
  } else {
    console.error("Admin command failed:", error instanceof Error ? error.message : error);
  }
  process.exit(1);
});
