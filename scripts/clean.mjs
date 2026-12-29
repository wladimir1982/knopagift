// Removes build output and caches from every workspace. Never touches source files,
// node_modules, environment files or local data (apps/api/.media holds uploaded media).
// Cross-platform (Node only).
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const workspaceRoots = ["apps", "packages"];
const targets = ["dist", ".next", ".turbo", "coverage", "storybook-static", "dev-dist"];

const dirs = [root];
for (const group of workspaceRoots) {
  const groupDir = join(root, group);
  if (!existsSync(groupDir)) continue;
  for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
    if (entry.isDirectory()) dirs.push(join(groupDir, entry.name));
  }
}

for (const dir of dirs) {
  const paths = [
    ...targets.map((name) => join(dir, name)),
    ...readdirSync(dir)
      .filter((name) => name.endsWith(".tsbuildinfo"))
      .map((name) => join(dir, name)),
  ];
  for (const path of paths) {
    if (!existsSync(path)) continue;
    rmSync(path, { recursive: true, force: true });
    console.log(`removed ${path.slice(root.length + 1) || "."}`);
  }
}
