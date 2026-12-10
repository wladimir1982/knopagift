// Claude Code PostToolUse hook: formats the edited file with Prettier and fixes it with ESLint.
// ESLint errors that remain after --fix are printed to stderr with exit code 2, so Claude fixes them.
// Files that Prettier or ESLint do not handle, ignored files and files outside the project are skipped.
// Cross-platform: plain Node, tools are loaded from the project's node_modules.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const ESLINT_EXTENSIONS = /\.(?:[cm]?js|jsx|[cm]?ts|tsx)$/;

const projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
const requireFromProject = createRequire(join(projectDir, "package.json"));

/** Loads a tool installed in the project, or returns null when it is not installed. */
async function load(name) {
  try {
    const module = await import(pathToFileURL(requireFromProject.resolve(name)).href);
    return module.default ?? module;
  } catch {
    return null;
  }
}

function editedFile() {
  const input = JSON.parse(readFileSync(0, "utf8") || "{}");
  const filePath = input.tool_input?.file_path;
  if (typeof filePath !== "string" || filePath === "") return null;

  const file = resolve(projectDir, filePath);
  const fromProject = relative(projectDir, file);
  const outside = fromProject.startsWith("..") || isAbsolute(fromProject);
  if (outside || fromProject.split(sep).includes("node_modules") || !existsSync(file)) return null;
  return file;
}

/** Fixes the file with ESLint. Returns a function that reports the remaining errors, or null. */
async function eslintFix(file) {
  if (!ESLINT_EXTENSIONS.test(file)) return null;
  const eslintModule = await load("eslint");
  if (!eslintModule) return null;
  const { ESLint } = eslintModule;

  const fixer = new ESLint({ cwd: projectDir, fix: true });
  if (await fixer.isPathIgnored(file)) return null;
  await ESLint.outputFixes(await fixer.lintFiles([file]));

  // Report from the final file content, after Prettier has run again, so positions are accurate.
  return async () => {
    const linter = new ESLint({ cwd: projectDir });
    const errors = ESLint.getErrorResults(await linter.lintFiles([file]));
    if (errors.length === 0) return "";
    const formatter = await linter.loadFormatter("stylish");
    return formatter.format(errors);
  };
}

async function prettierFormat(file) {
  const prettier = await load("prettier");
  if (!prettier) return;

  const ignorePath = [join(projectDir, ".gitignore"), join(projectDir, ".prettierignore")];
  const info = await prettier.getFileInfo(file, { ignorePath, resolveConfig: true });
  if (info.ignored || !info.inferredParser) return;

  const source = readFileSync(file, "utf8");
  const options = (await prettier.resolveConfig(file)) ?? {};
  const output = await prettier.format(source, { ...options, filepath: file });
  if (output !== source) writeFileSync(file, output);
}

try {
  const file = editedFile();
  if (file) {
    await prettierFormat(file);
    const reportErrors = await eslintFix(file);
    if (reportErrors) await prettierFormat(file);
    const errors = reportErrors ? await reportErrors() : "";
    if (errors) {
      process.stderr.write(`ESLint errors remain in ${relative(projectDir, file)}:\n${errors}`);
      process.exit(2);
    }
  }
} catch (error) {
  // A broken hook must not block editing: report it and exit with a non-blocking code.
  process.stderr.write(
    `format-and-lint hook failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
}
