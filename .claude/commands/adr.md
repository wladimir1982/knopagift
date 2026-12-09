---
description: Draft a new architecture decision record from the template
argument-hint: <short title>
---

Draft an ADR titled "$ARGUMENTS".

1. Find the next free number in `docs/adr/` (four digits).
2. Copy `docs/adr/template.md` to `docs/adr/NNNN-<kebab-case-title>.md`.
3. Fill in context, at least two real options with pros and cons, weighted criteria specific to KnopaGift (one developer, phone-first admin, three locales, small VPS, portfolio value), and a recommendation. Status: **Proposed**.
4. Do not write the decision as final: present the options and the recommendation to Volodymyr **in Ukrainian** and wait for his choice.
5. After he decides, set the status to **Accepted**, complete Decision and Consequences, and update the index in `docs/adr/README.md`.
