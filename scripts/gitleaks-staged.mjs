// Scans staged changes for secrets with gitleaks (pre-commit hook).
// gitleaks is a separate binary (Windows: `winget install gitleaks`). When it is not installed the
// hook warns and lets the commit through; the `secrets` check in CI scans the full history.
// Needs gitleaks 8.19 or newer for the `git --staged` subcommand.
import { spawnSync } from "node:child_process";

const result = spawnSync("gitleaks", ["git", "--staged", "--redact", "--verbose", "--no-banner"], {
  stdio: "inherit",
});

if (result.error && "code" in result.error && result.error.code === "ENOENT") {
  console.warn(
    "\n⚠ gitleaks is not installed: staged changes were NOT scanned for secrets.\n" +
      "  Install gitleaks 8.30.1 (Windows: winget install gitleaks); CI scans the full history.\n",
  );
  process.exit(0);
}
if (result.error) throw result.error;
process.exit(result.status ?? 1);
