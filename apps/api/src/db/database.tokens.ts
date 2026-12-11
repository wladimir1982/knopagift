import type { NodePgDatabase } from "drizzle-orm/node-postgres";

/** Injection token of the Drizzle instance: `@Inject(DATABASE) db: Database`. */
export const DATABASE = Symbol("DATABASE");

/** Injection token of the `pg` pool under it. Services use DATABASE; this is for infrastructure. */
export const PG_POOL = Symbol("PG_POOL");

// No tables yet. The first catalog task passes the schema relations to drizzle() in
// database.module.ts and to this type (NodePgDatabase<typeof relations>).
export type Database = NodePgDatabase;
