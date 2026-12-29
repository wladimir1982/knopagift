import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadMediaStorageConfig } from "./media-storage.config";

const DEVELOPMENT = { isProduction: false, port: 4100 };
const PRODUCTION = { isProduction: true, port: 4000 };
const API_DIRECTORY = resolve(__dirname, "..", "..");
/** Placeholders, not real credentials. */
const S3 = {
  MEDIA_STORAGE: "s3",
  MEDIA_S3_ENDPOINT: "https://account.r2.example",
  MEDIA_S3_ACCESS_KEY_ID: "test-access-key",
  MEDIA_S3_SECRET_ACCESS_KEY: "test-secret-key",
  MEDIA_PUBLIC_URL: "https://media.example",
};

describe("local storage", () => {
  it("is the default outside production, in apps/api/.media", () => {
    expect(loadMediaStorageConfig({}, DEVELOPMENT)).toMatchObject({
      driver: "local",
      directory: join(API_DIRECTORY, ".media"),
      origin: "http://localhost:4100",
    });
  });

  it("is refused in production, and nothing is assumed there", () => {
    expect(() => loadMediaStorageConfig({ MEDIA_STORAGE: "local" }, PRODUCTION)).toThrow(
      /MEDIA_STORAGE=local must not be used in production/,
    );
    expect(() => loadMediaStorageConfig({}, PRODUCTION)).toThrow(/MEDIA_STORAGE is required/);
  });

  it("reads its folder, origin and secret", () => {
    const secret = "test-media-local-secret-0123456789abcdef";
    const env = {
      MEDIA_LOCAL_DIR: "tmp/other",
      MEDIA_LOCAL_ORIGIN: "https://api.tunnel.example",
      MEDIA_LOCAL_SECRET: secret,
    };
    expect(loadMediaStorageConfig(env, DEVELOPMENT)).toEqual({
      driver: "local",
      directory: join(API_DIRECTORY, "tmp", "other"),
      origin: "https://api.tunnel.example",
      secret,
    });
  });

  it("generates a different secret at every start when none is set", () => {
    const [first, second] = [0, 1].map(() => {
      const config = loadMediaStorageConfig({}, DEVELOPMENT);
      return config.driver === "local" ? config.secret : "";
    });
    expect(first?.length).toBeGreaterThanOrEqual(32);
    expect(first).not.toBe(second);
  });

  it("refuses a short secret without repeating it, and an origin with a path", () => {
    expect(() => loadMediaStorageConfig({ MEDIA_LOCAL_SECRET: "short" }, DEVELOPMENT)).toThrow(
      /^MEDIA_LOCAL_SECRET must be at least 32 bytes$/,
    );
    expect(() =>
      loadMediaStorageConfig({ MEDIA_LOCAL_ORIGIN: "http://localhost:4000/" }, DEVELOPMENT),
    ).toThrow(/MEDIA_LOCAL_ORIGIN/);
  });
});

describe("S3 storage", () => {
  it("reads the endpoint, credentials and public URL; bucket names have defaults", () => {
    expect(loadMediaStorageConfig(S3, PRODUCTION)).toEqual({
      driver: "s3",
      endpoint: "https://account.r2.example",
      accessKeyId: "test-access-key",
      secretAccessKey: "test-secret-key",
      buckets: { media: "media", "media-private": "media-private" },
      publicUrl: "https://media.example",
    });
  });

  it.each([
    "MEDIA_S3_ENDPOINT",
    "MEDIA_S3_ACCESS_KEY_ID",
    "MEDIA_S3_SECRET_ACCESS_KEY",
    "MEDIA_PUBLIC_URL",
  ])("requires %s", (name) => {
    expect(() => loadMediaStorageConfig({ ...S3, [name]: " " }, PRODUCTION)).toThrow(
      `${name} is required when MEDIA_STORAGE=s3`,
    );
  });

  it("accepts only https origins and never repeats a wrong one", () => {
    for (const value of [
      "http://account.r2.example",
      "https://account.r2.example/media",
      "https://user:hidden@account.r2.example",
    ]) {
      expect(() => loadMediaStorageConfig({ ...S3, MEDIA_S3_ENDPOINT: value }, PRODUCTION)).toThrow(
        /^MEDIA_S3_ENDPOINT must be https:\/\/host, without a path or trailing slash$/,
      );
    }
  });

  it("refuses one bucket for public and private files, and invalid names", () => {
    expect(() =>
      loadMediaStorageConfig({ ...S3, MEDIA_S3_PRIVATE_BUCKET: "media" }, PRODUCTION),
    ).toThrow(/must differ/);
    expect(() =>
      loadMediaStorageConfig({ ...S3, MEDIA_S3_PUBLIC_BUCKET: "Media/x" }, PRODUCTION),
    ).toThrow(/MEDIA_S3_PUBLIC_BUCKET is not a bucket name/);
  });
});

it("refuses an unknown driver", () => {
  expect(() => loadMediaStorageConfig({ MEDIA_STORAGE: "ftp" }, DEVELOPMENT)).toThrow(
    /must be local or s3/,
  );
});
