// Database schema (ADR-0005, rule 2): one file per module (catalog.ts, orders.ts, …), re-exported
// here. drizzle-kit reads this folder to generate migrations into apps/api/drizzle/.
//
// Tables are snake_case in the database and camelCase in TypeScript. Drizzle 1.0 sets that per
// table: define them with `snakeCase.table(...)` from drizzle-orm/pg-core (ESLint forbids the bare
// `pgTable`). Plural table names: `products`, `product_translations`.
//
// No tables yet: they come with the catalog tasks (E2).
export {};
