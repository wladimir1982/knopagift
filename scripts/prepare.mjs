// Installs the git hooks (husky) after `pnpm install`. Skipped in CI, in production installs and
// whenever husky is not installed (e.g. `pnpm install --prod`), so those installs do not fail.
if (process.env.CI || process.env.NODE_ENV === "production") process.exit(0);

try {
  const { default: husky } = await import("husky");
  const message = husky();
  if (message) console.log(message);
} catch (error) {
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "ERR_MODULE_NOT_FOUND"
  ) {
    process.exit(0);
  }
  throw error;
}
