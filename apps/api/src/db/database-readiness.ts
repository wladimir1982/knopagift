import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Pool, QueryConfig } from "pg";
import { PG_POOL } from "./database.tokens";

/**
 * Client-side limit for the readiness query. Together with the pool's connection timeout, a hung
 * database answers "not ready" within seconds instead of holding the request.
 */
const READINESS_QUERY_TIMEOUT_MS = 2_000;

/** `pg` reads `query_timeout` per query as well as per client (lib/client.js); @types/pg omits it. */
type QueryConfigWithTimeout = QueryConfig & { query_timeout: number };

/** Answers whether the database accepts queries, for the readiness check. */
@Injectable()
export class DatabaseReadiness {
  private readonly logger = new Logger(DatabaseReadiness.name);

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Runs `select 1`. Never throws: a failure is logged here, the caller only gets `false`. */
  async isReady(): Promise<boolean> {
    const query: QueryConfigWithTimeout = {
      text: "select 1",
      query_timeout: READINESS_QUERY_TIMEOUT_MS,
    };
    try {
      await this.pool.query(query);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Database is not ready: ${message}`);
      return false;
    }
  }
}
