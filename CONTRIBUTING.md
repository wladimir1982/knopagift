# Contributing

How work moves from an idea to `main`. The process is small on purpose: one owner, one reviewer, every change traceable.

## Language

- Everything in the repository is in **English**: code, comments, commit messages, issues, pull requests, docs.
- Product content is translated (PL, EN, UK); the admin UI is in Ukrainian. Those strings live in translation files, not in code.

## Roles

| Who                    | Role                                                                             |
| ---------------------- | -------------------------------------------------------------------------------- |
| @wladimir1982          | Product owner and reviewer. Approves opening every pull request and every merge. |
| Claude (cloud session) | Architect and reviewer: plan, ADRs, issues, PR reviews, design prototypes.       |
| Claude Code (IntelliJ) | Implementation in branches; runs the apps and tests locally.                     |

Shared memory lives in the repository, not in chats: [`docs/plan.md`](docs/plan.md), [`docs/adr/`](docs/adr/README.md) and `CLAUDE.md`.

## Workflow (GitHub Flow)

1. Pick an issue in **Ready** on the project board.
2. Branch from `main`: `<type>/<issue-number>-<short-slug>`, for example `feat/42-product-list` or `chore/9-repository-foundation`.
3. Commit in small steps (see below). Lint, typecheck and tests pass locally.
4. When the task is done, ask the owner: _"Issue #N is ready — may I open the PR?"_
5. **Only after approval**, open a PR using the template, with `Closes #N`.
6. CI must be green (see [CI](#ci)). Review together; discuss decisions in the PR.
7. Squash-merge into `main`. The PR title becomes the commit message, and the issue closes automatically.

`main` is always deployable. Nobody pushes to `main` directly.

## Commits

[Conventional Commits](https://www.conventionalcommits.org/):

```text
<type>(<scope>): <summary in imperative mood>
```

- **Types:** `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`
- **Scopes:** `web`, `admin`, `api`, `ui`, `contracts`, `api-client`, `config`, `infra`, `docs`, `adr`, `deps`
- The scope is optional (`docs: fix a typo`), but when present it must be in the list. The summary starts with a lowercase letter.
- Example: `feat(admin): upload product photos from the camera`

The lists live in [`commitlint.config.js`](commitlint.config.js), which the `commit-msg` hook enforces; this file and `CLAUDE.md` must match it.

## Git hooks

`pnpm install` installs the hooks (husky):

- **pre-commit:** lint-staged runs ESLint (`--fix`) and Prettier on staged files, then [gitleaks](https://github.com/gitleaks/gitleaks) scans the staged changes for secrets.
- **commit-msg:** commitlint checks the message.

gitleaks is a separate program: install version 8.19 or newer once (Windows: `winget install gitleaks`; macOS: `brew install gitleaks`). Without it the hook warns and lets the commit through; the `secrets` check in CI scans the full history and fails on a finding.

Do not bypass the hooks with `--no-verify`. If a hook is wrong, fix the hook.

API contract: after changing API routes, DTOs or `packages/contracts`, run `pnpm generate` and commit `apps/api/openapi.json` and `packages/api-client/src/generated/` with the change. Never edit those generated files by hand.

Formatting: `pnpm format` writes, `pnpm format:check` checks. Shared configs live in `packages/config` (TypeScript, ESLint, Prettier).

## CI

GitHub Actions runs on every pull request and on every push to `main`. `main` is protected: changes arrive only through a pull request, and these three checks must pass (the rule applies to admins too; no approval is required):

| Required check | Workflow                                         | What it does                                                                                                                                                                                                                                                                                                          |
| -------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `verify`       | [`ci.yml`](.github/workflows/ci.yml)             | `pnpm install --frozen-lockfile`, `format:check`, `lint`, `typecheck`, `test`, `build`; then the API contract drift check: `pnpm generate --force` must leave the working tree clean ([ADR-0004](docs/adr/0004-api-contract.md), rule 6). If it fails with _"run pnpm generate and commit"_, do exactly that locally. |
| `secrets`      | [`ci.yml`](.github/workflows/ci.yml)             | gitleaks (the same version as the local hook, checksum-verified) scans the full git history.                                                                                                                                                                                                                          |
| `pr-title`     | [`pr-title.yml`](.github/workflows/pr-title.yml) | commitlint checks the PR title, because squash-merge turns it into the commit message on `main`. Fix it by editing the title; the check re-runs on its own.                                                                                                                                                           |

- A new push to a PR cancels its previous run; runs on `main` are never cancelled.
- Turborepo's cache is kept between runs, so unchanged workspaces are not rebuilt; the drift check ignores the cache.
- Every action is pinned to a commit SHA with its version in a comment. Dependabot ([`.github/dependabot.yml`](.github/dependabot.yml)) proposes updates weekly as `ci(deps): bump …` PRs.
- To upgrade gitleaks, change `GITLEAKS_VERSION` and `GITLEAKS_SHA256` in `ci.yml` together (the checksum is in the release's `gitleaks_<version>_checksums.txt`), and use the same version locally.

## Definition of Done

A task is done when:

- [ ] The acceptance criteria in the issue are met.
- [ ] Code is typed (no `any` without a comment explaining why), passes lint and is formatted (`pnpm format:check`).
- [ ] Tests cover the new behaviour (unit; e2e for user flows).
- [ ] User-facing text exists in every enabled locale (PL, EN, UK; admin in UK).
- [ ] It works on a phone and on desktop, in Chrome, Firefox and Safari.
- [ ] It is accessible: keyboard, screen-reader labels, contrast (WCAG 2.2 AA).
- [ ] Docs and ADRs are updated when behaviour or a decision changed.

## Decisions

A choice that is hard to reverse, affects several parts, or that we argued about gets an ADR. Copy [`docs/adr/template.md`](docs/adr/template.md), open it as a PR, discuss, merge when accepted.

## Secrets

Never commit secrets or real customer data. Configuration goes in `.env` (ignored); every variable is documented in `.env.example`.
