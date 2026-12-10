// Lints files outside the workspaces; each workspace has its own eslint.config.js.
import { prettier, scripts } from "@knopagift/config/eslint";

export default [...scripts, ...prettier];
