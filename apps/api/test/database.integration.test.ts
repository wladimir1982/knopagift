import { readdirSync } from "node:fs";
import type { INestApplication } from "@nestjs/common";
import type { Pool } from "pg";
import request from "supertest";
import type { App } from "supertest/types";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PG_POOL } from "../src/db/database.tokens";
import { MIGRATIONS_FOLDER, runMigrations } from "../src/db/migrations";
import { createTestApp } from "./support/test-app";
import { createTestDatabase, withClient, type TestDatabase } from "./support/test-database";

let database: TestDatabase;
let testDatabaseUrl: string;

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
    database = await createTestDatabase({ migrate: true });
    testDatabaseUrl = database.url;
  });

  afterAll(async () => {
    await database.drop();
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

  it("creates the job queue tables, and nothing on a second run", async () => {
    const readVersion = () =>
      withClient(testDatabaseUrl, (client) =>
        client.query<{ version: number }>("select version from pgboss.version"),
      );
    const before = await readVersion();
    expect(before.rows).toHaveLength(1);
    await runMigrations(testDatabaseUrl);
    expect((await readVersion()).rows).toEqual(before.rows);
  });

  it("reports a queue migration that pg-boss refuses to run", async () => {
    await withClient(testDatabaseUrl, (client) =>
      client.query(
        "insert into pgboss.bam (name, version, status, table_name, command) values ('test', 1, 'rejected', 'job_common', 'select 1')",
      ),
    );
    try {
      await expect(runMigrations(testDatabaseUrl)).rejects.toThrow(/rejected/);
    } finally {
      await withClient(testDatabaseUrl, (client) =>
        client.query("delete from pgboss.bam where name = 'test'"),
      );
    }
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
      app = await createTestApp({ NODE_ENV: "test", DATABASE_URL: testDatabaseUrl });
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
