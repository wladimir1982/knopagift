// Shared ESLint flat configs. Each workspace composes them in its own eslint.config.js:
//
//   export default [...base({ tsconfigRootDir: import.meta.dirname }), ...react, ...prettier];
import js from "@eslint/js";
import nextPlugin from "@next/eslint-plugin-next";
import { defineConfig } from "eslint/config";
import eslintConfigPrettier from "eslint-config-prettier/flat";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

/** Generated or built files that are never linted. */
export const ignores = {
  name: "knopagift/ignores",
  ignores: [
    "**/dist/**",
    "**/.next/**",
    "**/.turbo/**",
    "**/coverage/**",
    "**/storybook-static/**",
    "**/dev-dist/**",
    "**/next-env.d.ts",
    "**/routeTree.gen.ts",
  ],
};

/** Module boundaries (ADR-0001): import other workspaces only through their public `exports`. */
const boundaries = {
  name: "knopagift/boundaries",
  rules: {
    "no-restricted-imports": [
      "error",
      {
        patterns: [
          {
            // Public subpath exports are listed explicitly; add new ones here when a package grows them.
            group: [
              "@knopagift/*/*",
              "!@knopagift/config/eslint",
              "!@knopagift/config/prettier",
              "!@knopagift/config/tsconfig/*.json",
              "!@knopagift/api-client/query",
            ],
            message:
              "Import from the package's public API (its exports), not its internals (ADR-0001).",
          },
          {
            group: ["**/packages/*/**", "**/apps/*/**"],
            message:
              "Do not reach into another workspace by path; depend on it and import its package name.",
          },
        ],
      },
    ],
  },
};

/**
 * TypeScript with type-aware rules (recommendedTypeChecked + projectService).
 * @param {{ tsconfigRootDir: string }} options the workspace directory (`import.meta.dirname`)
 */
export function base({ tsconfigRootDir }) {
  return defineConfig(
    ignores,
    js.configs.recommended,
    ...tseslint.configs.recommendedTypeChecked,
    {
      name: "knopagift/typescript",
      languageOptions: {
        parserOptions: {
          // Every TypeScript file, tool configs included, must belong to the workspace tsconfig.json.
          projectService: true,
          tsconfigRootDir,
        },
      },
      rules: {
        "@typescript-eslint/consistent-type-imports": [
          "error",
          { fixStyle: "inline-type-imports" },
        ],
        "@typescript-eslint/no-unused-vars": [
          "error",
          { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
        ],
      },
    },
    {
      name: "knopagift/javascript",
      files: ["**/*.{js,mjs,cjs}"],
      ...tseslint.configs.disableTypeChecked,
      languageOptions: {
        ...tseslint.configs.disableTypeChecked.languageOptions,
        globals: globals.node,
      },
    },
    boundaries,
  );
}

/**
 * Plain Node.js scripts outside the workspaces (repository root, scripts/, .claude/hooks/).
 * These files must be JavaScript: TypeScript belongs in a workspace with a tsconfig.
 */
export const scripts = defineConfig(ignores, js.configs.recommended, {
  name: "knopagift/scripts",
  languageOptions: { globals: globals.node },
});

/** Node.js code (NestJS API). Decorated classes are often empty, e.g. modules. */
export const node = [
  {
    name: "knopagift/node",
    languageOptions: { globals: globals.node },
    rules: {
      "@typescript-eslint/no-extraneous-class": "off",
    },
  },
];

/** React in the browser: hooks rules and accessibility (web, admin, ui). */
export const react = [
  {
    // Custom hooks often live in .ts files, so the hooks rules cover all source files.
    name: "knopagift/react-hooks",
    files: ["**/*.{js,jsx,ts,tsx}"],
    ...reactHooks.configs.flat.recommended,
  },
  {
    name: "knopagift/browser",
    files: ["**/*.{jsx,tsx}"],
    languageOptions: { globals: globals.browser },
  },
  { ...jsxA11y.flatConfigs.recommended, name: "knopagift/jsx-a11y", files: ["**/*.{jsx,tsx}"] },
];

/**
 * Next.js rules, including Core Web Vitals (storefront).
 * @param {{ rootDir: string }} options the Next.js app directory (`import.meta.dirname`), so the
 *   rules work the same when ESLint runs from the repository root (lint-staged, Claude Code hook)
 */
export function next({ rootDir }) {
  return [
    {
      name: "knopagift/next",
      ...nextPlugin.configs["core-web-vitals"],
      settings: { next: { rootDir } },
    },
  ];
}

/** Turns off rules that conflict with Prettier. Always last. */
export const prettier = [eslintConfigPrettier];
