// Scans staged changes for secrets with gitleaks (pre-commit hook).
// gitleaks is a separate binary (Windows: `winget install gitleaks`). When it is not installed the
// hook warns and lets the commit through; CI runs gitleaks on every push and enforces it (#18).
import { spawnSync } from "node:child_process";

const result = spawnSync("gitleaks", ["git", "--staged", "--redact", "--no-banner"], {
  stdio: "inherit",
});

if (result.error && "code" in result.error && result.error.code === "ENOENT") {
  console.warn(
    "\n⚠ gitleaks is not installed: staged changes were NOT scanned for secrets.\n" +
      "  Install it (Windows: winget install gitleaks) — CI scans every push anyway.\n",
  );
  process.exit(0);
}
if (result.error) throw result.error;
process.exit(result.status ?? 1);
