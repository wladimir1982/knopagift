import uk from "./uk.json";

/**
 * Admin UI strings. The admin is Ukrainian only (ADR-0003); keeping strings in a file lets
 * another language be added later without touching components. No i18n library yet: chosen in E1.
 */
export const messages = uk;

export type Messages = typeof uk;
