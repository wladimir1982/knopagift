export interface ApiConfig {
  port: number;
  /** Origins allowed by CORS (the admin app). */
  adminOrigins: string[];
  isProduction: boolean;
}

const DEFAULT_PORT = 4000;
const DEV_ADMIN_ORIGIN = "http://localhost:5173";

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

  return { port, adminOrigins, isProduction };
}
