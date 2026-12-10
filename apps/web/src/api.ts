// The only place the storefront configures the API client (ADR-0004). Every API caller imports
// from this module. Server-only: API_URL has no NEXT_PUBLIC_ prefix, so it never reaches the
// browser, and the "server-only" import fails the build if a client component imports this module.
//
// Without API_URL the client stays unconfigured and every call throws a clear error instead of
// silently calling localhost. Pass Next.js cache options per call, e.g.
//   healthCheck({ next: { tags: [cacheTags.home()] } })
import "server-only";
import { configureApiClient } from "@knopagift/api-client";

const apiUrl = process.env.API_URL;
if (apiUrl) configureApiClient({ baseUrl: apiUrl });

export * from "@knopagift/api-client";
