/// <reference types="vite/client" />
import type { Decorator, Preview } from "@storybook/react-vite";
import { useLayoutEffect, type ReactNode } from "react";
import { I18nProvider } from "../src/i18n-provider.js";
import { checkStory } from "./check-story.js";
import "../src/styles/index.css";

/** Sets the theme as an explicit choice does in the apps, so all of the page follows it. */
function Theme({ theme, children }: { theme: "light" | "dark"; children: ReactNode }) {
  // After the effects of the story: ThemeSwitch applies the stored theme when it mounts.
  useLayoutEffect(() => document.documentElement.setAttribute("data-theme", theme));
  return children;
}

const withTheme: Decorator = (Story, { globals }) => (
  <Theme theme={globals.theme === "dark" ? "dark" : "light"}>
    <Story />
  </Theme>
);

const withLocale: Decorator = (Story, { globals }) => (
  <I18nProvider locale={String(globals.locale)}>
    <Story />
  </I18nProvider>
);

/** The space around the content of a page, as in the apps. */
const withPadding: Decorator = (Story) => (
  <div style={{ padding: "1rem" }}>
    <Story />
  </div>
);

const preview: Preview = {
  decorators: [withTheme, withLocale, withPadding],
  globalTypes: {
    theme: {
      description: "Theme",
      toolbar: {
        icon: "contrast",
        dynamicTitle: true,
        items: [
          { value: "light", title: "Light" },
          { value: "dark", title: "Dark" },
        ],
      },
    },
    locale: {
      description: "Locale of dates, numbers and React Aria's own texts",
      toolbar: {
        icon: "globe",
        dynamicTitle: true,
        items: [
          { value: "pl", title: "Polski" },
          { value: "en", title: "English" },
          { value: "uk", title: "Українська" },
        ],
      },
    },
  },
  initialGlobals: { theme: "light", locale: "pl" },
  parameters: {
    layout: "fullscreen",
    // A violation fails `pnpm test:stories`.
    a11y: { test: "error" },
    viewport: {
      options: {
        phone: { name: "Phone", styles: { width: "360px", height: "800px" }, type: "mobile" },
      },
    },
  },
  afterEach: () => checkStory(),
};

export default preview;
