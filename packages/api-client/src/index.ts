// Public API: configuration, errors and the generated request functions (fetch, no React).
// TanStack Query hooks live in "@knopagift/api-client/query".
export { ApiError, configureApiClient, type ApiClientOptions } from "./http";
export * from "./generated/fetch/client";
