import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

// `pnpm test:integration`: tests against a real PostgreSQL 18 (ADR-0005, rule 6), never a mock.
// They connect to DATABASE_URL (default: the local Docker Compose database, pnpm db:up; the service
// container in CI). Each test file works in its own temporary database, so existing data is never
// touched.
export default defineConfig({
  plugins: [swc.vite({ module: { type: "es6" } })],
  test: {
    environment: "node",
    include: ["src/**/*.integration.test.ts", "test/**/*.integration.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
