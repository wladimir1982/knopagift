import { describe, expect, it } from "vitest";
import { loadConfig, loadDatabaseUrl } from "./config";

const DATABASE_URL = "postgres://user:secret@127.0.0.1:5432/knopagift";

describe("loadConfig", () => {
  it("reads the database URL", () => {
    expect(loadConfig({ NODE_ENV: "test", DATABASE_URL }).databaseUrl).toBe(DATABASE_URL);
  });

  it("requires DATABASE_URL in production and defaults to the local database otherwise", () => {
    expect(() =>
      loadConfig({ NODE_ENV: "production", ADMIN_ORIGIN: "https://admin.example" }),
    ).toThrow(/DATABASE_URL is required in production/);
    expect(loadDatabaseUrl({ NODE_ENV: "development", DATABASE_URL: "  " })).toBe(
      "postgres://knopagift:knopagift@127.0.0.1:5432/knopagift",
    );
  });

  it("accepts only PostgreSQL URLs and never repeats the value", () => {
    expect(loadDatabaseUrl({ DATABASE_URL: "postgresql://localhost/db" })).toBe(
      "postgresql://localhost/db",
    );
    expect(() => loadDatabaseUrl({ DATABASE_URL: "mysql://user:secret@host/db" })).toThrow(
      /^DATABASE_URL must start with postgres:\/\/ or postgresql:\/\/$/,
    );
    expect(() => loadDatabaseUrl({ DATABASE_URL: "user:secret@host" })).toThrow(
      /^DATABASE_URL (is not a valid URL|must start with)/,
    );
  });
});
