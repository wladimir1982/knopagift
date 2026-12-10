const DEV_API_URL = "http://localhost:4000";

function resolveApiUrl(): string {
  const configured = import.meta.env.VITE_API_URL;
  const value = configured || (import.meta.env.DEV ? DEV_API_URL : undefined);
  // A production build without VITE_API_URL must fail loudly instead of calling the user's localhost.
  if (!value) throw new Error("VITE_API_URL is not set for this build");
  return value.replace(/\/+$/, "");
}

/** Base URL of the API (ADR-0004), without a trailing slash. */
export const API_URL: string = resolveApiUrl();
