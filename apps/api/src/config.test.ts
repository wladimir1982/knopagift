import { describe, expect, it } from "vitest";
import { DEV_ADMIN_CODE_SECRET, loadConfig, loadDatabaseUrl, loadTrustProxy } from "./config";

const DATABASE_URL = "postgres://user:secret@127.0.0.1:5432/knopagift";
/** A placeholder of the required length, not a real secret. */
const ADMIN_CODE_SECRET = "test-admin-code-secret-0123456789abcdef";
/** What production requires for media; its own tests are in media-storage.config.test.ts. */
const MEDIA = {
  MEDIA_STORAGE: "s3",
  MEDIA_S3_ENDPOINT: "https://account.r2.invalid",
  MEDIA_S3_ACCESS_KEY_ID: "test-access-key",
  MEDIA_S3_SECRET_ACCESS_KEY: "test-secret-key",
  MEDIA_PUBLIC_URL: "https://media.invalid",
};

describe("loadConfig", () => {
  it("reads the database URL", () => {
    expect(loadConfig({ NODE_ENV: "test", DATABASE_URL }).databaseUrl).toBe(DATABASE_URL);
  });

  it("requires DATABASE_URL in production and defaults to the local database otherwise", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: "production",
        ADMIN_ORIGIN: "https://admin.example",
        ADMIN_RP_ID: "example",
      }),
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

describe("admin origins and WebAuthn relying party", () => {
  const production = { NODE_ENV: "production", DATABASE_URL, ADMIN_CODE_SECRET, ...MEDIA };

  it("defaults to the local admin app outside production", () => {
    const config = loadConfig({ NODE_ENV: "development", DATABASE_URL });
    expect(config.adminOrigins).toEqual(["http://localhost:5173"]);
    expect(config.adminRpId).toBe("localhost");
  });

  it("requires ADMIN_ORIGIN and ADMIN_RP_ID in production", () => {
    expect(() => loadConfig(production)).toThrow(/ADMIN_ORIGIN is required/);
    expect(() =>
      loadConfig({ ...production, ADMIN_ORIGIN: "https://admin.knopagift.com" }),
    ).toThrow(/ADMIN_RP_ID is required/);
  });

  it("accepts the registrable domain or the host itself as the RP id", () => {
    const origins = { ...production, ADMIN_ORIGIN: "https://admin.knopagift.com" };
    expect(loadConfig({ ...origins, ADMIN_RP_ID: "knopagift.com" }).adminRpId).toBe(
      "knopagift.com",
    );
    expect(loadConfig({ ...origins, ADMIN_RP_ID: "admin.knopagift.com" }).adminRpId).toBe(
      "admin.knopagift.com",
    );
    expect(() => loadConfig({ ...origins, ADMIN_RP_ID: "evil.com" })).toThrow(/ADMIN_RP_ID/);
    // A suffix is not a parent domain.
    expect(() => loadConfig({ ...origins, ADMIN_RP_ID: "gift.com" })).toThrow(/ADMIN_RP_ID/);
  });

  it("defaults the RP id to the admin app's host outside production", () => {
    const config = loadConfig({
      NODE_ENV: "development",
      DATABASE_URL,
      ADMIN_ORIGIN: "https://kg.tunnel.example",
    });
    expect(config.adminRpId).toBe("kg.tunnel.example");
  });

  it("accepts only bare origins, and only https ones in production", () => {
    const rpId = { ADMIN_RP_ID: "knopagift.com" };
    expect(() =>
      loadConfig({ ...production, ...rpId, ADMIN_ORIGIN: "http://admin.knopagift.com" }),
    ).toThrow(/https in production/);
    expect(() =>
      loadConfig({ ...production, ...rpId, ADMIN_ORIGIN: "https://admin.knopagift.com/" }),
    ).toThrow(/must list origins/);
    expect(() => loadConfig({ NODE_ENV: "test", DATABASE_URL, ADMIN_ORIGIN: "admin" })).toThrow(
      /invalid origin/,
    );
  });
});

describe("ADMIN_CODE_SECRET", () => {
  const production = {
    NODE_ENV: "production",
    DATABASE_URL,
    ADMIN_ORIGIN: "https://admin.knopagift.com",
    ADMIN_RP_ID: "knopagift.com",
    ...MEDIA,
  };

  it("defaults to the development value outside production", () => {
    expect(loadConfig({ NODE_ENV: "development", DATABASE_URL }).adminCodeSecret).toBe(
      DEV_ADMIN_CODE_SECRET,
    );
  });

  it("is required in production", () => {
    expect(() => loadConfig(production)).toThrow(/ADMIN_CODE_SECRET is required in production/);
    expect(loadConfig({ ...production, ADMIN_CODE_SECRET }).adminCodeSecret).toBe(
      ADMIN_CODE_SECRET,
    );
  });

  it("refuses the development and the .env.example values in production", () => {
    expect(() => loadConfig({ ...production, ADMIN_CODE_SECRET: DEV_ADMIN_CODE_SECRET })).toThrow(
      /must not be the development or example value/,
    );
    const example = "replace-with-the-output-of-openssl-rand-base64-32";
    expect(() => loadConfig({ ...production, ADMIN_CODE_SECRET: example })).toThrow(
      /must not be the development or example value/,
    );
  });

  it("needs at least 32 bytes and never repeats the value", () => {
    const short = "too-short-secret-1234567890abcd";
    expect(() =>
      loadConfig({ NODE_ENV: "development", DATABASE_URL, ADMIN_CODE_SECRET: short }),
    ).toThrow(/^ADMIN_CODE_SECRET must be at least 32 bytes \(openssl rand -base64 32\)$/);
  });
});

describe("media storage", () => {
  it("must be configured in production, and not as the local disk", () => {
    const production = {
      NODE_ENV: "production",
      DATABASE_URL,
      ADMIN_CODE_SECRET,
      ADMIN_ORIGIN: "https://admin.knopagift.com",
      ADMIN_RP_ID: "knopagift.com",
    };
    expect(() => loadConfig(production)).toThrow(/MEDIA_STORAGE is required in production/);
    expect(() => loadConfig({ ...production, MEDIA_STORAGE: "local" })).toThrow(
      /must not be used in production/,
    );
    expect(loadConfig({ ...production, ...MEDIA }).mediaStorage.driver).toBe("s3");
  });
});

describe("loadTrustProxy", () => {
  it("is off unless set", () => {
    expect(loadTrustProxy(undefined)).toBe(false);
    expect(loadTrustProxy("  ")).toBe(false);
  });

  it("accepts a hop count", () => {
    expect(loadTrustProxy("1")).toBe(1);
    expect(() => loadTrustProxy("0")).toThrow(/from 1 to 10/);
    expect(() => loadTrustProxy("11")).toThrow(/from 1 to 10/);
  });

  it("accepts proxy addresses, CIDR ranges and Express address names", () => {
    expect(loadTrustProxy("10.0.0.1, 172.16.0.0/12,fd00::/8,loopback")).toEqual([
      "10.0.0.1",
      "172.16.0.0/12",
      "fd00::/8",
      "loopback",
    ]);
  });

  it("never trusts every proxy", () => {
    expect(() => loadTrustProxy("true")).toThrow(/TRUST_PROXY/);
    expect(() => loadTrustProxy("*")).toThrow(/TRUST_PROXY/);
    expect(() => loadTrustProxy("0.0.0.0/33")).toThrow(/TRUST_PROXY/);
    expect(() => loadTrustProxy("proxy.internal")).toThrow(/TRUST_PROXY/);
  });
});
