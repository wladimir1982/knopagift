import uk from "./uk.json";

/**
 * Texts the API writes itself: the admin e-mails, Ukrainian only like the admin (ADR-0003). Keeping
 * them in a file lets another language be added without touching the code. No i18n library: the
 * API only needs `{name}` placeholders.
 */
export const messages = uk;

export type Messages = typeof uk;

/** Replaces every `{name}` in `template`; a placeholder without a value is a bug, so it throws. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`No value for the placeholder {${name}}`);
    return String(value);
  });
}

/** The lines of an e-mail body, filled and joined. */
export function fillLines(
  lines: readonly string[],
  values: Record<string, string | number>,
): string {
  return lines.map((line) => fill(line, values)).join("\n");
}
