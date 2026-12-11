import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { relations } from "./relations";

/** Injection token of the Drizzle instance: `@Inject(DATABASE) db: Database`. */
export const DATABASE = Symbol("DATABASE");

/** Injection token of the `pg` pool under it. Services use DATABASE; this is for infrastructure. */
export const PG_POOL = Symbol("PG_POOL");

export type Database = NodePgDatabase<typeof relations>;

/** The `tx` of `db.transaction(async (tx) => …)`: passed explicitly to the services that take part. */
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
