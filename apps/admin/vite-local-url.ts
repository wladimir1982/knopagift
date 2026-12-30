import type { Plugin } from "vite";

/**
 * The dev server listens on 127.0.0.1 and would print that address. Sign-in works only on
 * `localhost`: passkeys and ADMIN_ORIGIN belong to it (README, admin sign-in).
 */
export const localUrlPlugin = {
  name: "knopagift:local-url",
  apply: "serve",
  configureServer(server) {
    const printUrls = server.printUrls.bind(server);
    server.printUrls = () => {
      const urls = server.resolvedUrls;
      if (urls) urls.local = urls.local.map((url) => url.replace("//127.0.0.1", "//localhost"));
      printUrls();
    };
  },
} satisfies Plugin;
