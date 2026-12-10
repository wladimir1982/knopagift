import { base, next, prettier, react } from "@knopagift/config/eslint";

export default [
  ...base({ tsconfigRootDir: import.meta.dirname }),
  ...react,
  ...next({ rootDir: import.meta.dirname }),
  ...prettier,
];
