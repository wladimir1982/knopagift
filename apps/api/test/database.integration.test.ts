import { randomBytes } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Client, type Pool } from "pg";
import request from "supertest";
import type { App } from "supertest/types";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module";
import { loadConfig, loadDatabaseUrl } from "../src/config";
import { configureApp } from "../src/configure-app";
import { PG_POOL } from "../src/db/database.tokens";
import { MIGRATIONS_FOLDER, runMigrations } from "../src/db/migrations";

// Real PostgreSQL 18, no mocks (ADR-0005, rule 6). Locally: pnpm db:up, then pnpm test:integration.
// DATABASE_URL comes from the environment, apps/api/.env or the local default (src/config.ts).
const ENV_FILE = join(__dirname, "..", ".env");
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const serverUrl = loadDatabaseUrl();
// A fresh, empty database for this file, so migrations start from zero and local data is safe.
// The name is generated here, never from input, so it can be quoted into SQL directly.
const testDatabase = `knopagift_test_${randomBytes(6).toString("hex")}`;
const testDatabaseUrl = (() => {
  const url = new URL(serverUrl);
  url.pathname = `/${testDatabase}`;
  return url.href;
})();

async function withClient<T>(url: string, use: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await use(client);
  } finally {
    await client.end();
  }
}

async function countAppliedMigrations(): Promise<number> {
  return withClient(testDatabaseUrl, async (client) => {
    const result = await client.query<{ count: string }>(
      "select count(*) from drizzle.__drizzle_migrations",
    );
    return Number(result.rows[0]?.count);
  });
}

describe("database (integration)", () => {
  // Every test starts from the migrated database, so each one can also run alone (-t).
  beforeAll(async () => {
    await withClient(serverUrl, (client) => client.query(`CREATE DATABASE "${testDatabase}"`));
    await runMigrations(testDatabaseUrl);
  });

  afterAll(async () => {
    await withClient(serverUrl, (client) =>
      client.query(`DROP DATABASE IF EXISTS "${testDatabase}" WITH (FORCE)`),
    );
  });

  it("applies every committed migration to an empty database", async () => {
    const folders = readdirSync(MIGRATIONS_FOLDER, { withFileTypes: true }).filter((entry) =>
      entry.isDirectory(),
    );
    expect(folders.length).toBeGreaterThan(0);
    expect(await countAppliedMigrations()).toBe(folders.length);
  });

  it("applies nothing when run again", async () => {
    const before = await countAppliedMigrations();
    await runMigrations(testDatabaseUrl);
    expect(await countAppliedMigrations()).toBe(before);
  });

  it("enables unaccent and pg_trgm", async () => {
    await withClient(testDatabaseUrl, async (client) => {
      const extensions = await client.query<{ extname: string }>(
        "select extname from pg_extension where extname in ('unaccent', 'pg_trgm') order by extname",
      );
      expect(extensions.rows.map((row) => row.extname)).toEqual(["pg_trgm", "unaccent"]);

      // They work, not only exist: Polish diacritics are dropped, a typo still matches.
      const search = await client.query<{ plain: string; similar: boolean }>(
        "select unaccent('Łódź, żółć') as plain, 'aniołek' % 'anilek' as similar",
      );
      expect(search.rows[0]).toEqual({ plain: "Lodz, zolc", similar: true });
    });
  });

  describe("readiness check", () => {
    let app: INestApplication;

    beforeAll(async () => {
      const config = loadConfig({ NODE_ENV: "test", DATABASE_URL: testDatabaseUrl });
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule.forRoot({ databaseUrl: config.databaseUrl })],
      }).compile();
      app = moduleRef.createNestApplication({ logger: false });
      configureApp(app, config);
      await app.init();
    });

    // The last test closes the app; this only cleans up when a test failed before it did.
    afterAll(async () => {
      if (!app.get<Pool>(PG_POOL).ended) await app.close();
    });

    it("passes against the migrated database, uncached", async () => {
      const response = await request(app.getHttpServer() as App)
        .get("/v1/public/health/ready")
        .expect(200);
      expect(response.body).toEqual({ status: "ok" });
      expect(response.headers["cache-control"]).toBe("no-store");
    });

    it("closes the pool when the application shuts down", async () => {
      const pool = app.get<Pool>(PG_POOL);
      expect(pool.ended).toBe(false);
      await app.close();
      expect(pool.ended).toBe(true);
    });
  });
});
