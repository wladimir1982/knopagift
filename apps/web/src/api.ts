// The only place the storefront configures the API client (ADR-0004). Every API caller imports
// from this module. Server-only: API_URL has no NEXT_PUBLIC_ prefix, so it never reaches the
// browser; do not import this module from client components until we have browser-side calls.
//
// Without API_URL the client stays unconfigured and every call throws a clear error instead of
// silently calling localhost. Pass Next.js cache options per call, e.g.
//   healthCheck({ next: { tags: [cacheTags.home()] } })
import { configureApiClient } from "@knopagift/api-client";

const apiUrl = process.env.API_URL;
if (apiUrl) configureApiClient({ baseUrl: apiUrl });

export * from "@knopagift/api-client";
