import { defineConfig } from "orval";

// Generates src/generated/ from apps/api/openapi.json (`pnpm generate`, ADR-0004).
// Types and request functions only: no Zod schemas and no response validation, because
// @knopagift/contracts is the single source of truth for schemas.
const input = { target: "../../apps/api/openapi.json" };

const mutator = { path: "./src/http.ts", name: "apiFetch" };

const shared = {
  mode: "single",
  httpClient: "fetch",
  // Each target cleans only its own folder, so the output is exactly what the spec produces.
  clean: true,
  formatter: "prettier",
  override: {
    mutator,
    // Functions return the response body; errors throw ApiError (see src/http.ts).
    fetch: { includeHttpResponseReturnType: false },
  },
} as const;

export default defineConfig({
  // Plain fetch functions: storefront (server components, Next.js cache tags) and anything else.
  fetch: {
    input,
    output: { ...shared, client: "fetch", target: "./src/generated/fetch/client.ts" },
  },
  // TanStack Query hooks for the admin (ADR-0003).
  query: {
    input,
    output: { ...shared, client: "react-query", target: "./src/generated/query/client.ts" },
  },
});
