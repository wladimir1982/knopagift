/** Base URL of the API (ADR-0004). Configured with VITE_API_URL; defaults to the local API. */
export const API_URL: string = import.meta.env.VITE_API_URL ?? "http://localhost:4000";
