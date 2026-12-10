import { base, prettier } from "@knopagift/config/eslint";

export default [...base({ tsconfigRootDir: import.meta.dirname }), ...prettier];
