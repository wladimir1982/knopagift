// Every story as a test in Chromium, once in each theme: `pnpm test:stories`.
import { storybookTest } from "@storybook/addon-vitest/vitest-plugin";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

const project = (theme: "light" | "dark") => ({
  plugins: [storybookTest({ initialGlobals: { theme, viewport: { value: "phone" } } })],
  test: {
    name: theme,
    browser: {
      enabled: true,
      headless: true,
      screenshotFailures: false,
      provider: playwright(),
      instances: [{ browser: "chromium" as const }],
    },
  },
});

export default defineConfig({ test: { projects: [project("light"), project("dark")] } });
