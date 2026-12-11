// drizzle-kit configuration (ADR-0005). Only `pnpm db:generate` uses it: migrations are applied by
// our own script (src/db/migrate.ts), so this file needs no database credentials.
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema",
  out: "./drizzle",
});
