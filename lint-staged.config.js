// Runs on staged files in the pre-commit hook. ESLint finds the nearest eslint.config.js per file.
export default {
  "*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}": [
    "eslint --fix --max-warnings=0 --no-warn-ignored",
    "prettier --write --ignore-unknown",
  ],
  "*.{json,md,yml,yaml,css,html}": "prettier --write --ignore-unknown",
};
