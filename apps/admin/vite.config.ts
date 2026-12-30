import { THEME_COLORS } from "@knopagift/ui";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { localUrlPlugin } from "./vite-local-url";
import { startupPlugin } from "./vite-startup";
import { themePlugin } from "./vite-theme";
import uk from "./src/i18n/uk.json" with { type: "json" };

export default defineConfig(({ command, mode }) => {
  if (
    command === "build" &&
    mode === "production" &&
    !loadEnv(mode, import.meta.dirname).VITE_API_URL
  ) {
    console.warn(
      "\n⚠ VITE_API_URL is not set: this admin build will refuse to start in a browser.\n",
    );
  }

  return {
    plugins: [
      // Must run before the React plugin.
      tanstackRouter({ target: "react", autoCodeSplitting: true }),
      react(),
      tailwindcss(),
      themePlugin,
      startupPlugin,
      localUrlPlugin,
      VitePWA({
        registerType: "autoUpdate",
        includeAssets: ["icon.svg", "apple-touch-icon.png"],
        manifest: {
          name: uk.app.name,
          short_name: uk.app.shortName,
          description: uk.app.description,
          lang: "uk",
          start_url: "/",
          display: "standalone",
          background_color: THEME_COLORS.light,
          theme_color: THEME_COLORS.light,
          // Placeholder icons until the brand assets exist (source: public/icon.svg).
          icons: [
            { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
            { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
            {
              src: "/icon-maskable-512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
          ],
        },
      }),
    ],
    // Without a host Vite listens only on [::1] on Windows, and `adb reverse` from a phone connects to
    // 127.0.0.1.
    server: { host: "127.0.0.1", port: 5173, strictPort: true },
    preview: { port: 4173, strictPort: true },
  };
});
