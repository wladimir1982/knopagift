// The only place the admin configures the API client (ADR-0004). Every API caller imports from
// this module, so the client is always configured before the first request.
import { configureApiClient } from "@knopagift/api-client";
import { API_URL } from "./env";

configureApiClient({ baseUrl: API_URL });

export { ApiError } from "@knopagift/api-client";
export * from "@knopagift/api-client/query";
