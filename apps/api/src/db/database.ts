import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import type { Database } from "./database.tokens";
import { relations } from "./relations";

/** The Drizzle instance over a `pg` pool, with the schema relations. Used by the module and scripts. */
export function createDatabase(pool: Pool): Database {
  return drizzle({ client: pool, relations });
}
