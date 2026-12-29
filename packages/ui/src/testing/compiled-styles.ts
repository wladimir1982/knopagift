// Test support: the design system's stylesheet as Tailwind compiles it, so tests read what browsers get.
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { compile } from "tailwindcss";

const STYLES = join(import.meta.dirname, "../styles");
const require = createRequire(import.meta.url);

/** The CSS for these class names; a name that is not a class of ours produces nothing. */
export async function compileStyles(classNames: string[] = []): Promise<string> {
  const compiled = await compile(await readFile(join(STYLES, "index.css"), "utf8"), {
    base: STYLES,
    loadStylesheet: async (id, base) => {
      const path = id === "tailwindcss" ? require.resolve("tailwindcss/index.css") : join(base, id);
      return { path, base: dirname(path), content: await readFile(path, "utf8") };
    },
  });
  return compiled.build(classNames);
}

export type Tokens = ReadonlyMap<string, string>;

function declarations(block: string): Tokens {
  return new Map(
    [...block.matchAll(/(--[\w-]+|color-scheme):\s*([^;{}]+);/g)].map(
      ([, name = "", value = ""]) => [name, value],
    ),
  );
}

/** The content of every `{ … }` block that opens right after `selector`. */
function blocksOf(css: string, selector: string): string[] {
  return css
    .split(`${selector} {`)
    .slice(1)
    .map((rest) => {
      let depth = 1;
      const end = [...rest].findIndex((char) => {
        if (char === "{") depth += 1;
        if (char === "}") depth -= 1;
        return depth === 0;
      });
      return rest.slice(0, end);
    });
}

const EXPLICIT = `&:where(:root[data-theme="dark"], :root[data-theme="dark"] *)`;
const SYSTEM = `&:where(:root:not([data-theme]), :root:not([data-theme]) *)`;

export interface ThemeTokens {
  light: Tokens;
  /** What `data-theme="dark"` changes. */
  dark: Tokens;
  /** What the system's dark scheme changes when there is no explicit choice. */
  systemDark: Tokens;
}

export async function themeTokens(): Promise<ThemeTokens> {
  const css = await compileStyles();
  const only = (selector: string, source: string) => {
    const [block, ...more] = blocksOf(source, selector);
    if (block === undefined || more.length > 0) throw new Error(`Expected one block: ${selector}`);
    return declarations(block);
  };
  const [system, ...more] = blocksOf(css, "@media (prefers-color-scheme: dark)");
  if (system === undefined || more.length > 0) throw new Error("Expected one system dark block");
  return {
    // The first declaration of a name wins: later blocks are for media queries. Dark values are
    // nested, and cut off.
    light: new Map(
      blocksOf(css, ":root, :host")
        .concat(blocksOf(css, ":root").map((block) => block.split("&:where")[0] ?? ""))
        .flatMap((block) => [...declarations(block)])
        .reverse(),
    ),
    dark: only(EXPLICIT, css),
    systemDark: only(SYSTEM, system),
  };
}

/** The final value of a token, with every `var(--other)` followed. */
export function resolveToken(tokens: Tokens, name: string): string {
  const value = tokens.get(name);
  if (value === undefined) throw new Error(`Unknown token ${name}`);
  const reference = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
  return reference ? resolveToken(tokens, reference) : value;
}
