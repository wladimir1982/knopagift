import { z } from "zod";

/** `GET /v1/public/health`: the process is up. Never touches the database. */
export const HealthResponseSchema = z.object({
  status: z.literal("ok"),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

/**
 * `GET /v1/public/health/ready`: the API can serve requests (the database answers). HTTP 200 with
 * `ok`, or HTTP 503 with `unavailable`; the body never carries error details.
 */
export const ReadinessResponseSchema = z.object({
  status: z.enum(["ok", "unavailable"]),
});

export type ReadinessResponse = z.infer<typeof ReadinessResponseSchema>;
