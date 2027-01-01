import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    // Longer than `asyncUtilTimeout` in the setup file, so a failed query says what it did not find.
    testTimeout: 15_000,
    setupFiles: ["./src/test-setup.ts"],
  },
});
