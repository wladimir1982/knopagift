import { base, node, prettier } from "@knopagift/config/eslint";

export default [...base({ tsconfigRootDir: import.meta.dirname }), ...node, ...prettier];
