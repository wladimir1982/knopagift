# Architecture decision records

An ADR records one significant decision: the context, the options we weighed, what we chose and what follows from it. We write one when a choice is hard to reverse, affects several parts of the system, or was argued about.

## Process

1. Open an issue with the **Architecture decision** template (label `type: adr`).
2. Copy [`template.md`](template.md) to `NNNN-short-title.md` (next free number, four digits).
3. Fill it in with status **Proposed** and open a PR; discussion happens in the PR.
4. On agreement, set status to **Accepted** and merge.
5. To change an accepted decision, write a new ADR that **supersedes** it. Accepted ADRs are never rewritten.
6. Dated notes may be appended to an accepted ADR for implementation details that do not change the decision. Changing the decision needs a new ADR that supersedes it.

## Index

| ADR                                       | Decision                                                                                  | Status      | Issue                                                      |
| ----------------------------------------- | ----------------------------------------------------------------------------------------- | ----------- | ---------------------------------------------------------- |
| [0001](0001-monorepo-tooling.md)          | Monorepo tooling: pnpm workspaces + Turborepo                                             | Accepted    | [#11](https://github.com/wladimir1982/knopagift/issues/11) |
| [0002](0002-storefront-rendering.md)      | Storefront rendering: cached by default, revalidated on events                            | Accepted    | [#12](https://github.com/wladimir1982/knopagift/issues/12) |
| [0003](0003-admin-application.md)         | Admin application: separate Vite + React SPA, PWA                                         | Accepted    | [#13](https://github.com/wladimir1982/knopagift/issues/13) |
| [0004](0004-api-contract.md)              | API contract: REST + OpenAPI, Zod as single source of truth                               | Accepted    | [#14](https://github.com/wladimir1982/knopagift/issues/14) |
| [0005](0005-data-model-and-orm.md)        | Data model and ORM: Drizzle ORM on PostgreSQL 18                                          | Accepted    | [#43](https://github.com/wladimir1982/knopagift/issues/43) |
| [0006](0006-authentication.md)            | Authentication: server-side sessions, passkeys for admins, e-mail codes for customers     | Accepted    | [#48](https://github.com/wladimir1982/knopagift/issues/48) |
| 0007                                      | Localisation                                                                              | Not started | —                                                          |
| 0008                                      | Hosting and database                                                                      | Not started | —                                                          |
| 0009                                      | Payments                                                                                  | Not started | —                                                          |
| 0010                                      | Shipping                                                                                  | Not started | —                                                          |
| 0011                                      | Images and video: processing, limits, uploads                                             | Not started | —                                                          |
| [0012](0012-styling-and-design-system.md) | Styling and design system: Tailwind CSS 4, React Aria Components, tokens as CSS variables | Proposed    | [#62](https://github.com/wladimir1982/knopagift/issues/62) |
| 0013                                      | Animation and 3D, performance budget                                                      | Not started | —                                                          |
| 0014                                      | Client state                                                                              | Not started | —                                                          |
| 0015                                      | Testing strategy                                                                          | Not started | —                                                          |
| 0016                                      | Monitoring and analytics                                                                  | Not started | —                                                          |
