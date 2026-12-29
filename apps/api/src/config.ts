import { isIP } from "node:net";
import {
  loadMediaStorageConfig,
  type MediaStorageConfig,
} from "./media-storage/media-storage.config";

/**
 * Which proxies Express trusts for `X-Forwarded-For`, i.e. where `req.ip` comes from: off, a number
 * of proxy hops, or proxy addresses. Never `true`: then anyone could set the header and pick their
 * own IP address, bypassing the per-IP rate limits (ADR-0006, notes).
 */
export type TrustProxy = false | number | string[];

export interface ApiConfig {
  port: number;
  /**
   * Origins of the admin app: allowed by CORS, by the Origin check on state-changing admin
   * requests, and as WebAuthn origins. The first one is used in enrolment links.
   */
  adminOrigins: string[];
  /** WebAuthn relying party id: the admin's registrable domain, e.g. `knopagift.com` (ADR-0006). */
  adminRpId: string;
  trustProxy: TrustProxy;
  isProduction: boolean;
  /** PostgreSQL connection string (ADR-0005). */
  databaseUrl: string;
  /**
   * Key of the HMAC that stores admin e-mail codes (ADR-0006, notes #51): a database dump alone
   * cannot be brute-forced for the live codes.
   */
  adminCodeSecret: string;
  /** Where product photos and videos are stored (ADR-0011). */
  mediaStorage: MediaStorageConfig;
}

const DEFAULT_PORT = 4000;
const DEV_ADMIN_ORIGIN = "http://localhost:5173";
/** The local Docker Compose database (pnpm db:up); local-only values, not a secret. */
const DEV_DATABASE_URL = "postgres://knopagift:knopagift@127.0.0.1:5432/knopagift";
/**
 * Used outside production when ADMIN_CODE_SECRET is unset; the API refuses it in production. Not a
 * secret: it is in the repository.
 */
export const DEV_ADMIN_CODE_SECRET = "development-only-admin-code-secret-never-use-in-production";
/** The placeholder in apps/api/.env.example; refused in production like the development value. */
const EXAMPLE_ADMIN_CODE_SECRET = "replace-with-the-output-of-openssl-rand-base64-32";
/** ADMIN_CODE_SECRET must be at least this many bytes. */
const MIN_ADMIN_CODE_SECRET_BYTES = 32;
/** More hops than any real deployment has: a larger value is a typo. */
const MAX_PROXY_HOPS = 10;
/** Address sets Express understands by name. */
const TRUST_PROXY_NAMES = new Set(["loopback", "linklocal", "uniquelocal"]);

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const isProduction = env.NODE_ENV === "production";

  const port = loadPort(env);
  const adminOrigins = loadAdminOrigins(env.ADMIN_ORIGIN, isProduction);
  const adminRpId = loadAdminRpId(env.ADMIN_RP_ID, adminOrigins, isProduction);

  return {
    port,
    adminOrigins,
    adminRpId,
    trustProxy: loadTrustProxy(env.TRUST_PROXY),
    isProduction,
    databaseUrl: loadDatabaseUrl(env),
    adminCodeSecret: loadAdminCodeSecret(env.ADMIN_CODE_SECRET, isProduction),
    mediaStorage: loadMediaStorageConfig(env, { isProduction, port }),
  };
}

/** The API's port; the worker needs it too, for the URLs of locally stored media. */
export function loadPort(env: NodeJS.ProcessEnv): number {
  const port = env.PORT ? Number(env.PORT) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`PORT must be an integer from 1 to 65535, got "${env.PORT}"`);
  }
  return port;
}

/** Errors never repeat the value: it is a secret. */
function loadAdminCodeSecret(value: string | undefined, isProduction: boolean): string {
  const secret = value?.trim() ?? "";
  if (secret === "") {
    if (isProduction) throw new Error("ADMIN_CODE_SECRET is required in production");
    return DEV_ADMIN_CODE_SECRET;
  }
  if (Buffer.byteLength(secret, "utf8") < MIN_ADMIN_CODE_SECRET_BYTES) {
    throw new Error(
      `ADMIN_CODE_SECRET must be at least ${MIN_ADMIN_CODE_SECRET_BYTES} bytes (openssl rand -base64 32)`,
    );
  }
  if (isProduction && (secret === DEV_ADMIN_CODE_SECRET || secret === EXAMPLE_ADMIN_CODE_SECRET)) {
    throw new Error("ADMIN_CODE_SECRET must not be the development or example value in production");
  }
  return secret;
}

function loadAdminOrigins(value: string | undefined, isProduction: boolean): string[] {
  const origins = (value ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (origins.length === 0) {
    if (isProduction) throw new Error("ADMIN_ORIGIN is required in production");
    return [DEV_ADMIN_ORIGIN];
  }
  for (const origin of origins) {
    let url: URL;
    try {
      url = new URL(origin);
    } catch {
      throw new Error(`ADMIN_ORIGIN contains an invalid origin: "${origin}"`);
    }
    // An origin is exactly scheme://host[:port]: no path, query, fragment or trailing slash.
    if (url.origin !== origin) {
      throw new Error(
        `ADMIN_ORIGIN must list origins such as https://admin.example, got "${origin}"`,
      );
    }
    if (isProduction && url.protocol !== "https:") {
      throw new Error(`ADMIN_ORIGIN must use https in production, got "${origin}"`);
    }
  }
  return origins;
}

function loadAdminRpId(
  value: string | undefined,
  adminOrigins: readonly string[],
  isProduction: boolean,
): string {
  const rpId = value?.trim().toLowerCase();
  if (!rpId) {
    if (isProduction) throw new Error("ADMIN_RP_ID is required in production");
    // The admin app's own host (localhost by default), so an https tunnel set in ADMIN_ORIGIN to
    // test on a phone works without also setting ADMIN_RP_ID.
    const [first = DEV_ADMIN_ORIGIN] = adminOrigins;
    return new URL(first).hostname;
  }
  // WebAuthn accepts an origin only when its host is the RP id or a subdomain of it.
  for (const origin of adminOrigins) {
    const host = new URL(origin).hostname;
    if (host !== rpId && !host.endsWith(`.${rpId}`)) {
      throw new Error(
        `ADMIN_RP_ID "${rpId}" must be the host of ${origin} or a parent domain of it`,
      );
    }
  }
  return rpId;
}

/** Parses TRUST_PROXY: unset, a hop count, or a comma-separated list of proxy addresses. */
export function loadTrustProxy(value: string | undefined): TrustProxy {
  const trimmed = value?.trim() ?? "";
  if (trimmed === "") return false;
  if (/^\d+$/.test(trimmed)) {
    const hops = Number(trimmed);
    if (hops < 1 || hops > MAX_PROXY_HOPS) {
      throw new Error(`TRUST_PROXY hop count must be from 1 to ${MAX_PROXY_HOPS}, got ${trimmed}`);
    }
    return hops;
  }
  const entries = trimmed
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  for (const entry of entries) {
    if (!isProxyAddress(entry)) {
      throw new Error(
        `TRUST_PROXY must be a hop count or proxy addresses (IP, CIDR, loopback, linklocal, ` +
          `uniquelocal), got "${entry}"`,
      );
    }
  }
  return entries;
}

function isProxyAddress(entry: string): boolean {
  if (TRUST_PROXY_NAMES.has(entry)) return true;
  const [address = "", prefix, ...rest] = entry.split("/");
  const version = isIP(address);
  if (version === 0 || rest.length > 0) return false;
  if (prefix === undefined) return true;
  if (!/^\d+$/.test(prefix)) return false;
  return Number(prefix) <= (version === 4 ? 32 : 128);
}

/**
 * Reads DATABASE_URL, shared by the API and the migration script. Required in production; otherwise
 * it defaults to the local Docker Compose database. Errors never repeat the value: it contains the
 * password.
 */
export function loadDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const value = env.DATABASE_URL?.trim();
  if (!value) {
    if (env.NODE_ENV === "production") throw new Error("DATABASE_URL is required in production");
    return DEV_DATABASE_URL;
  }
  let protocol: string;
  try {
    protocol = new URL(value).protocol;
  } catch {
    throw new Error("DATABASE_URL is not a valid URL");
  }
  if (protocol !== "postgres:" && protocol !== "postgresql:") {
    throw new Error("DATABASE_URL must start with postgres:// or postgresql://");
  }
  return value;
}
