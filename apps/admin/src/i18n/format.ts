/** Replaces `{name}` placeholders in a message. */
export function format(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (placeholder, name: string) => values[name] ?? placeholder);
}

const dateTime = new Intl.DateTimeFormat("uk", { dateStyle: "medium", timeStyle: "short" });

/** An ISO 8601 time from the API, in the device's time zone. */
export function formatDateTime(iso: string): string {
  return dateTime.format(new Date(iso));
}
