import { base, prettier, react } from "@knopagift/config/eslint";

export default [...base({ tsconfigRootDir: import.meta.dirname }), ...react, ...prettier];
