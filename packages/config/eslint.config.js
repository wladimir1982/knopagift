import { base, prettier } from "./eslint/index.js";

export default [...base({ tsconfigRootDir: import.meta.dirname }), ...prettier];
