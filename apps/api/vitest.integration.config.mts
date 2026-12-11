import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

// `pnpm test:integration`: tests against a real PostgreSQL 18 (ADR-0005, rule 6), never a mock.
// They need DATABASE_URL (apps/api/.env locally, the service container in CI); each test file works
// in its own temporary database, so the data in DATABASE_URL is never touched.
export default defineConfig({
  plugins: [swc.vite({ module: { type: "es6" } })],
  test: {
    environment: "node",
    include: ["src/**/*.integration.test.ts", "test/**/*.integration.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
