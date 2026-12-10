# 0001. Monorepo tooling: pnpm workspaces + Turborepo

- **Status:** Accepted
- **Date:** 2026-12-08
- **Deciders:** @wladimir1982, Claude
- **Issue:** #11

## Context

KnopaGift lives in one repository with three applications and three shared packages:

- `apps/web` — Next.js storefront
- `apps/admin` — Vite + React admin PWA
- `apps/api` — NestJS API
- `packages/ui`, `packages/api-client`, `packages/config`

We need a package manager that links local packages, and a task runner that builds, tests and lints only what changed, with caching locally and in CI.

Constraints specific to this project:

- One developer, working on Windows in IntelliJ IDEA; deployment on Linux.
- Small graph (6 projects), expected to grow slowly.
- Each app should stay runnable with its own native tooling (`next`, `vite`, `nest`), so problems are easy to trace and tools can be upgraded independently.
- CI on GitHub Actions free minutes; build time matters.
- The repository is a portfolio piece: the setup should be mainstream and easy for a reviewer to read.

## Options

### Option A — pnpm workspaces + Turborepo

- **Pros:** minimal configuration (one `turbo.json`); apps keep their native CLIs; local and remote caching; runs only affected tasks; widely used with Next.js; low lock-in — removing Turborepo leaves plain pnpm scripts.
- **Cons:** no built-in module-boundary enforcement; no code generators; the dependency graph is derived from `package.json` only.

### Option B — pnpm workspaces + Nx

- **Pros:** precise project graph; built-in `enforce-module-boundaries` lint rule; generators for Next.js, NestJS, React; `nx migrate` for upgrades; Nx Console plugin for IntelliJ; strong in enterprise settings.
- **Cons:** more configuration and concepts (plugins, executors, `project.json`); apps run through Nx plugins, which hides native tooling; plugin versions are coupled; harder to leave.

## Criteria

| Criterion                                      | Weight | A: Turborepo                      | B: Nx                   |
| ---------------------------------------------- | ------ | --------------------------------- | ----------------------- |
| Setup and maintenance effort for one developer | high   | low                               | medium–high             |
| Transparency: apps run with native tooling     | high   | yes                               | partly, via plugins     |
| Caching and affected-only CI                   | high   | yes                               | yes, more precise graph |
| Module-boundary enforcement                    | medium | via ESLint + `exports`            | built in                |
| Code generators                                | low    | no (Claude Code commands instead) | built in                |
| Lock-in / ease of leaving                      | medium | low                               | high                    |
| Fit for a 6-project graph                      | medium | good                              | more than needed        |

## Decision

We use **pnpm workspaces + Turborepo**.

Nx's main strengths — boundary enforcement at scale, generators, very large graphs — pay off for teams and repositories with dozens of projects. For one developer and six projects, Turborepo gives the same caching and affected-only runs with far less machinery, and keeps every app on its native tooling.

## Consequences

- **Positive:**
  - Root `package.json` with `pnpm-workspace.yaml` and `turbo.json`; tasks `dev`, `build`, `lint`, `typecheck`, `test` defined once and run across the graph.
  - Each app keeps its own scripts and can be run alone (`pnpm --filter web dev`).
  - CI caches Turborepo output and runs only affected tasks.
- **Negative / accepted trade-offs:**
  - Module boundaries are our responsibility: each package exposes a public API through `exports` in `package.json`, and an ESLint import rule forbids deep imports into another package's internals.
  - No generators: repeated scaffolding (a NestJS module, a page, a component) becomes Claude Code commands in `.claude/`.
- **Follow-ups:**
  - #15 Monorepo skeleton: set up `pnpm-workspace.yaml`, `turbo.json`, root scripts, pin pnpm via `packageManager`.
  - #16 Shared tooling: ESLint rule against cross-package deep imports.
  - #18 CI: Turborepo cache in GitHub Actions.
  - Decide on remote cache (Vercel Remote Cache, self-hosted, or none) when CI time justifies it.
