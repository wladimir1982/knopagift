export interface ApiConfig {
  port: number;
  /** Origins allowed by CORS (the admin app). */
  adminOrigins: string[];
  isProduction: boolean;
  /** PostgreSQL connection string (ADR-0005). */
  databaseUrl: string;
}

const DEFAULT_PORT = 4000;
const DEV_ADMIN_ORIGIN = "http://localhost:5173";
/** The local Docker Compose database (pnpm db:up); local-only values, not a secret. */
const DEV_DATABASE_URL = "postgres://knopagift:knopagift@127.0.0.1:5432/knopagift";

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const isProduction = env.NODE_ENV === "production";

  const port = env.PORT ? Number(env.PORT) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`PORT must be an integer from 1 to 65535, got "${env.PORT}"`);
  }

  const adminOrigins = (env.ADMIN_ORIGIN ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (adminOrigins.length === 0) {
    if (isProduction) throw new Error("ADMIN_ORIGIN is required in production");
    adminOrigins.push(DEV_ADMIN_ORIGIN);
  }

  return { port, adminOrigins, isProduction, databaseUrl: loadDatabaseUrl(env) };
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
