import swc from "unplugin-swc";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  // SWC compiles NestJS decorators with metadata, which Vite's default transform does not emit.
  plugins: [swc.vite({ module: { type: "es6" } })],
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    // Tests that need PostgreSQL run with `pnpm test:integration` (vitest.integration.config.mts).
    exclude: [...configDefaults.exclude, "**/*.integration.test.ts"],
  },
});
