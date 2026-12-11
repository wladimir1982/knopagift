import { base, node, prettier } from "@knopagift/config/eslint";

export default [
  ...base({ tsconfigRootDir: import.meta.dirname }),
  ...node,
  ...prettier,
  {
    // ADR-0005, rule 2: snake_case in the database. Drizzle 1.0 sets casing per table, so the
    // plain builders, which keep the TypeScript names, are not allowed.
    files: ["src/**/*.ts"],
    rules: {
      // The typescript-eslint variant, so the shared no-restricted-imports (ADR-0001) is kept.
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "drizzle-orm/pg-core",
              importNames: ["pgTable", "pgView", "pgMaterializedView", "pgSchema"],
              message:
                "Use snakeCase.table / .view / .materializedView / .schema from drizzle-orm/pg-core (ADR-0005: snake_case in the database).",
            },
          ],
        },
      ],
    },
  },
];
