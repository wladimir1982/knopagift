---
description: Start work on a GitHub issue — read it, branch from main, propose a plan
argument-hint: <issue-number>
---

Start work on issue #$ARGUMENTS.

1. Run `gh issue view $ARGUMENTS --comments` and read the issue, its epic and any linked ADRs in `docs/adr/`.
2. Make sure the working tree is clean (`git status`). If it is not, stop and tell Volodymyr.
3. Update `main`: `git switch main` and `git fetch origin`, then fast-forward `main` to `origin/main`.
4. Create the branch `<type>/$ARGUMENTS-<short-slug>` from `main`, where `<type>` is `feat`, `fix`, `docs`, `chore`, `refactor`, `test`, `ci` or `build` to match the work.
5. Reply to Volodymyr **in Ukrainian** with:
   - a two-sentence summary of the goal;
   - the implementation plan as a numbered list (files and packages you will touch);
   - any decision the issue or ADRs do not settle, as a question.
6. **Wait for his go-ahead before writing code.**
