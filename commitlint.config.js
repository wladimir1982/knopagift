// Conventional Commits. This file is the single source of truth for commit types and scopes;
// CONTRIBUTING.md and CLAUDE.md repeat the lists and must match.

export const types = [
  "feat",
  "fix",
  "docs",
  "style",
  "refactor",
  "perf",
  "test",
  "build",
  "ci",
  "chore",
  "revert",
];

/** The scope is optional (e.g. `docs: …`), but when present it must be one of these. */
export const scopes = [
  "web",
  "admin",
  "api",
  "ui",
  "contracts",
  "api-client",
  "config",
  "infra",
  "docs",
  "adr",
  "deps",
];

export default {
  extends: ["@commitlint/config-conventional"],
  rules: {
    "type-enum": [2, "always", types],
    "scope-enum": [2, "always", scopes],
    "scope-empty": [0],
  },
};
