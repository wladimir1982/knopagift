// Where media is stored (ADR-0011), read from the environment by loadConfig() at start-up.
import { randomBytes } from "node:crypto";
import { join, resolve } from "node:path";
import type { LocalMediaStorageOptions } from "./local-media-storage";
import type { S3MediaStorageOptions } from "./s3-media-storage";

export type MediaStorageConfig =
  ({ driver: "local" } & LocalMediaStorageOptions) | ({ driver: "s3" } & S3MediaStorageOptions);

/** apps/api, from src/media-storage/ and dist/media-storage/ alike. */
const API_DIRECTORY = join(__dirname, "..", "..");
/** Data, not a cache: git ignores it and `pnpm clean` keeps it. */
const DEFAULT_LOCAL_DIRECTORY = ".media";
const MIN_LOCAL_SECRET_BYTES = 32;
/** The bucket naming rules of R2. */
const BUCKET_NAME = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

export function loadMediaStorageConfig(
  env: NodeJS.ProcessEnv,
  { isProduction, port }: { isProduction: boolean; port: number },
): MediaStorageConfig {
  const driver = read(env, "MEDIA_STORAGE");
  if (driver === undefined && isProduction) {
    throw new Error("MEDIA_STORAGE is required in production");
  }
  switch (driver) {
    case undefined:
    case "local":
      if (isProduction) throw new Error("MEDIA_STORAGE=local must not be used in production");
      return loadLocalConfig(env, port);
    case "s3":
      return loadS3Config(env);
    default:
      throw new Error(`MEDIA_STORAGE must be local or s3, got "${driver}"`);
  }
}

function loadLocalConfig(env: NodeJS.ProcessEnv, port: number): MediaStorageConfig {
  const origin = read(env, "MEDIA_LOCAL_ORIGIN") ?? `http://localhost:${port}`;
  if (parseUrl(origin)?.origin !== origin) {
    throw new Error(
      `MEDIA_LOCAL_ORIGIN must be an origin such as http://localhost:4000, got "${origin}"`,
    );
  }
  const secret = read(env, "MEDIA_LOCAL_SECRET");
  if (secret !== undefined && Buffer.byteLength(secret, "utf8") < MIN_LOCAL_SECRET_BYTES) {
    // Never repeats the value: it is a secret.
    throw new Error(`MEDIA_LOCAL_SECRET must be at least ${MIN_LOCAL_SECRET_BYTES} bytes`);
  }
  return {
    driver: "local",
    directory: resolve(API_DIRECTORY, read(env, "MEDIA_LOCAL_DIR") ?? DEFAULT_LOCAL_DIRECTORY),
    origin,
    // Generated: upload URLs stop working when the API restarts, which only matters for 15 minutes.
    secret: secret ?? randomBytes(MIN_LOCAL_SECRET_BYTES).toString("base64url"),
  };
}

function loadS3Config(env: NodeJS.ProcessEnv): MediaStorageConfig {
  const buckets = {
    media: loadBucket(env, "MEDIA_S3_PUBLIC_BUCKET", "media"),
    "media-private": loadBucket(env, "MEDIA_S3_PRIVATE_BUCKET", "media-private"),
  };
  if (buckets.media === buckets["media-private"]) {
    // Originals and photos with GPS data would be public.
    throw new Error("MEDIA_S3_PUBLIC_BUCKET and MEDIA_S3_PRIVATE_BUCKET must differ");
  }
  return {
    driver: "s3",
    endpoint: loadHttpsUrl(env, "MEDIA_S3_ENDPOINT"),
    accessKeyId: required(env, "MEDIA_S3_ACCESS_KEY_ID"),
    secretAccessKey: required(env, "MEDIA_S3_SECRET_ACCESS_KEY"),
    buckets,
    publicUrl: loadHttpsUrl(env, "MEDIA_PUBLIC_URL"),
  };
}

function loadBucket(env: NodeJS.ProcessEnv, name: string, fallback: string): string {
  const bucket = read(env, name) ?? fallback;
  if (!BUCKET_NAME.test(bucket)) throw new Error(`${name} is not a bucket name: "${bucket}"`);
  return bucket;
}

/** An https origin. The value is not repeated: a pasted URL can contain credentials. */
function loadHttpsUrl(env: NodeJS.ProcessEnv, name: string): string {
  const value = required(env, name);
  const url = parseUrl(value);
  if (url?.protocol !== "https:" || url.origin !== value) {
    throw new Error(`${name} must be https://host, without a path or trailing slash`);
  }
  return value;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = read(env, name);
  if (value === undefined) throw new Error(`${name} is required when MEDIA_STORAGE=s3`);
  return value;
}

function read(env: NodeJS.ProcessEnv, name: string): string | undefined {
  return env[name]?.trim() || undefined;
}

function parseUrl(value: string): URL | undefined {
  return URL.canParse(value) ? new URL(value) : undefined;
}
