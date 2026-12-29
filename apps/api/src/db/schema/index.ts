// Database schema (ADR-0005, rule 2): one file per module, re-exported here. drizzle-kit reads this
// file to generate migrations into apps/api/drizzle/; relations live in ../relations.ts.
//
// Tables are snake_case in the database and camelCase in TypeScript. Drizzle 1.0 sets that per
// table: define them with `snakeCase.table(...)` from drizzle-orm/pg-core (ESLint forbids the bare
// `pgTable`). Plural table names: `products`, `product_translations`.
export * from "./common";
export * from "./catalog";
export * from "./media";
export * from "./admin-auth";
