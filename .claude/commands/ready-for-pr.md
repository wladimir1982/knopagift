---
description: Check the current branch against the Definition of Done and ask to open a PR
---

Prepare the current branch for a pull request.

1. Identify the issue number from the branch name (`<type>/<issue>-<slug>`).
2. Run the checks that exist in this repository and fix failures: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`. If a script does not exist yet, say so instead of skipping silently.
3. Run the `code-reviewer` agent on `git diff main...HEAD` and fix every blocking finding.
4. Walk through the Definition of Done in `CONTRIBUTING.md` and note any item that does not apply.
5. Draft the PR title (Conventional Commits) and body from `.github/pull_request_template.md`, in English, with `Closes #<issue>`.
6. Show Volodymyr, **in Ukrainian**, a short summary of what changed, the check results, and anything he should look at first. Then ask exactly: "Задача #<issue> готова — можна відкрити PR?"
7. **Only after he says yes:** push the branch and open the PR with `gh pr create --base main --title "<title>" --body-file <file>`.
