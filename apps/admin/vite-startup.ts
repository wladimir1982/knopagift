import type { Plugin } from "vite";

/** Large parts that only some pages need. The size warning of Vite is too coarse to notice them. */
const NOT_AT_START = [/\/node_modules\/zod\//, /\/packages\/ui\/dist\/(?:button|toast)\.js$/];

/** Fails the build when the start-up JavaScript contains Zod or the React Aria components (#78). */
export const startupPlugin = {
  name: "knopagift:startup",
  apply: "build",
  generateBundle(_options, bundle) {
    // The entry files and everything they import statically: a browser loads all of it at once.
    const atStart = new Set(
      Object.values(bundle).flatMap((file) =>
        file.type === "chunk" && file.isEntry ? [file.fileName] : [],
      ),
    );
    // A set also visits what is added while it is being read.
    for (const fileName of atStart) {
      const chunk = bundle[fileName];
      if (chunk?.type !== "chunk") continue;
      for (const imported of chunk.imports) atStart.add(imported);
      const found = Object.keys(chunk.modules)
        .map((id) => id.replaceAll("\\", "/"))
        .find((id) => NOT_AT_START.some((pattern) => pattern.test(id)));
      if (found) {
        this.error(
          `${found} is in the start-up JavaScript. A route file or a module it imports uses it outside the page component: move that code to src/components.`,
        );
      }
    }
  },
} satisfies Plugin;
