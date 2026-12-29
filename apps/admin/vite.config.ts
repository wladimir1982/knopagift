import { THEME_COLORS, THEME_SCRIPT } from "@knopagift/ui";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import uk from "./src/i18n/uk.json" with { type: "json" };

/** Adds the theme script and the toolbar colours to index.html, from the values in packages/ui. */
const theme: Plugin = {
  name: "knopagift:theme",
  transformIndexHtml: () => [
    ...(["light", "dark"] as const).map((scheme) => ({
      tag: "meta",
      attrs: {
        name: "theme-color",
        media: `(prefers-color-scheme: ${scheme})`,
        content: THEME_COLORS[scheme],
      },
      injectTo: "head" as const,
    })),
    { tag: "script", children: THEME_SCRIPT, injectTo: "head" },
  ],
};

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
      theme,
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
    server: { port: 5173, strictPort: true },
    preview: { port: 4173, strictPort: true },
  };
});
