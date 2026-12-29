// @vitest-environment node
import { beforeAll, describe, expect, it } from "vitest";
import {
  compileStyles,
  resolveToken,
  themeTokens,
  type ThemeTokens,
  type Tokens,
} from "../testing/compiled-styles.js";

/** WCAG 2.2 AA: 1.4.3 for text, 1.4.11 for the outline of controls and the focus indicator. */
const TEXT_CONTRAST = 4.5;
const NON_TEXT_CONTRAST = 3;

const PAGE_BACKGROUNDS = ["surface", "surface-raised"];
const PAGE_TEXTS = ["text", "text-muted", "accent", "accent-hover", "danger", "success"];
const CONTROLS = ["border-strong", "focus"];
/** Colours that carry no information, so they need no contrast. */
const DECORATIVE = ["border", "backdrop"];

const pairs = (foregrounds: string[], backgrounds: string[], minimum: number) =>
  foregrounds.flatMap((foreground) =>
    backgrounds.map((background) => ({ foreground, background, minimum })),
  );

const PAIRS = [
  ...pairs(PAGE_TEXTS, PAGE_BACKGROUNDS, TEXT_CONTRAST),
  ...pairs(["on-accent"], ["accent", "accent-hover"], TEXT_CONTRAST),
  ...pairs(["on-danger"], ["danger", "danger-hover"], TEXT_CONTRAST),
  ...pairs(["text", "text-muted", "danger"], ["highlight"], TEXT_CONTRAST),
  ...pairs(["focus"], ["highlight"], NON_TEXT_CONTRAST),
  ...pairs(CONTROLS, PAGE_BACKGROUNDS, NON_TEXT_CONTRAST),
];

/** WCAG relative luminance of `#rrggbb`. */
function luminance(hex: string): number {
  const channels = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex)?.slice(1);
  if (!channels) throw new Error(`Colour tokens must be #rrggbb, got ${hex}`);
  const [r = 0, g = 0, b = 0] = channels.map((channel) => {
    const value = parseInt(channel, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(one: string, other: string): number {
  const [light = 0, dark = 0] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

let tokens: ThemeTokens;
let themes: Record<"light" | "dark", Tokens>;
beforeAll(async () => {
  tokens = await themeTokens();
  themes = { light: tokens.light, dark: new Map([...tokens.light, ...tokens.dark]) };
});

/** Names of the semantic colours: primitives are numbered (`--color-neutral-500`). */
const semanticColors = (from: Tokens) =>
  [...from.keys()]
    .filter((name) => name.startsWith("--color-") && !/-\d+$/.test(name))
    .map((name) => name.replace("--color-", ""));

describe("contrast", () => {
  it("is measured as WCAG defines it", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21);
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });

  describe.each(["light", "dark"] as const)("in the %s theme", (theme) => {
    it.each(PAIRS)("$foreground on $background is at least $minimum:1", (pair) => {
      const color = (name: string) => resolveToken(themes[theme], `--color-${name}`);
      const ratio = contrast(color(pair.foreground), color(pair.background));
      expect(ratio).toBeGreaterThanOrEqual(pair.minimum);
    });
  });

  it("covers every semantic colour, so a new one cannot be forgotten", () => {
    const covered = new Set([
      ...PAIRS.flatMap(({ foreground, background }) => [foreground, background]),
      ...DECORATIVE,
    ]);
    expect(semanticColors(tokens.light).sort()).toEqual([...covered].sort());
  });
});

describe("dark theme", () => {
  it("is the same for an explicit choice and for the system's scheme", () => {
    expect(tokens.dark.size).toBeGreaterThan(0);
    expect(tokens.systemDark).toEqual(tokens.dark);
  });

  it("changes every semantic colour and the browser's own controls", () => {
    expect(semanticColors(tokens.dark).sort()).toEqual(semanticColors(tokens.light).sort());
    expect([...tokens.dark.keys()]).toEqual(
      expect.arrayContaining(["--shade-raised", "--shade-overlay"]),
    );
    expect(tokens.light.get("color-scheme")).toBe("light");
    expect(tokens.dark.get("color-scheme")).toBe("dark");
  });
});

it("reads the values without media queries as the light theme", () => {
  expect(tokens.light.get("--transition-duration-fast")).toBe("120ms");
});

describe("Tailwind classes", () => {
  it("exist for our semantic tokens", async () => {
    const classes = {
      "bg-surface": "var(--color-surface)",
      "p-4": "var(--spacing-4)",
      "min-h-target": "var(--spacing-target)",
      "rounded-card": "var(--radius-card)",
      "shadow-raised": "var(--shade-raised)",
      "shadow-overlay": "var(--shade-overlay)",
      "z-overlay": "var(--z-index-overlay)",
      "duration-fast": "var(--transition-duration-fast)",
      "ease-standard": "var(--ease-standard)",
      "font-heading": "var(--font-heading)",
      "max-w-page": "var(--container-page)",
    };
    for (const [className, value] of Object.entries(classes)) {
      const css = await compileStyles([className]);
      expect(css.split(`.${className} {`)[1]?.split("}")[0], className).toContain(value);
    }
  });

  it("do not exist for the default theme or for primitive tokens", async () => {
    const foreign = ["bg-blue-500", "bg-neutral-500", "p-5", "text-3xl", "shadow-md", "rounded-lg"];
    expect(await compileStyles(foreign)).toBe(await compileStyles());
  });
});
