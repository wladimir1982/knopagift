import { HealthResponseSchema, type HealthResponse } from "@knopagift/contracts";
import { API_URL } from "../env";

// Hand-written until @knopagift/api-client is generated (#16); then this becomes a generated hook.
export async function fetchHealth(): Promise<HealthResponse> {
  const response = await fetch(`${API_URL}/v1/public/health`);
  if (!response.ok) throw new Error(`Health check failed with HTTP ${response.status}`);
  return HealthResponseSchema.parse(await response.json());
}

export const healthQueryKey = ["health"] as const;
