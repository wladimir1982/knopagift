import {
  Inject,
  Injectable,
  Logger,
  Module,
  type DynamicModule,
  type OnApplicationShutdown,
} from "@nestjs/common";
import { Pool } from "pg";
import { createDatabase } from "./database";
import { DatabaseReadiness } from "./database-readiness";
import { DATABASE, PG_POOL, type Database } from "./database.tokens";

export interface DatabaseModuleOptions {
  /** PostgreSQL connection string. */
  url: string;
  /** Most connections in the pool. */
  poolSize?: number;
}

/** The default of `pg`. */
export const DEFAULT_POOL_SIZE = 10;

/**
 * How long a request waits for a connection (new, or free in the pool) before it fails. Short, so
 * an unreachable database fails requests and the readiness check fast instead of hanging them.
 */
const CONNECTION_TIMEOUT_MS = 2_000;

@Injectable()
class PoolShutdown implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

/**
 * One Drizzle instance over one `pg` pool for the whole API (ADR-0005, rule 7). The pool connects
 * lazily, on the first query: creating the module never touches the database, so OpenAPI
 * generation and tests that do not query it need no database (rule 8). The pool is closed on
 * application shutdown.
 */
@Module({})
export class DatabaseModule {
  static forRoot(options: DatabaseModuleOptions): DynamicModule {
    return {
      module: DatabaseModule,
      global: true,
      providers: [
        {
          provide: PG_POOL,
          useFactory: (): Pool => {
            const pool = new Pool({
              connectionString: options.url,
              max: options.poolSize ?? DEFAULT_POOL_SIZE,
              connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
            });
            // An idle client that loses its connection emits "error" on the pool; without a
            // listener Node treats it as unhandled and the process exits.
            const logger = new Logger(DatabaseModule.name);
            pool.on("error", (error) => {
              logger.error(`Idle database connection failed: ${error.message}`);
            });
            return pool;
          },
        },
        {
          provide: DATABASE,
          inject: [PG_POOL],
          useFactory: (pool: Pool): Database => createDatabase(pool),
        },
        PoolShutdown,
        DatabaseReadiness,
      ],
      exports: [DATABASE, PG_POOL, DatabaseReadiness],
    };
  }
}
