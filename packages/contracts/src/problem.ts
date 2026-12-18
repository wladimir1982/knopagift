import { z } from "zod";

/**
 * Stable machine-readable error codes (ADR-0004, rule 3). The admin app maps them to Ukrainian
 * messages and the storefront to the current locale; the `title` is for developers only. Adding a
 * code is safe; renaming or removing one breaks clients.
 */
export const ERROR_CODES = [
  // Any surface
  "bad_request",
  "validation_failed",
  "unauthenticated",
  "forbidden",
  "not_found",
  "conflict",
  "payload_too_large",
  "rate_limited",
  "internal_error",
  // Admin authentication (ADR-0006)
  "origin_not_allowed",
  "sign_in_failed",
  "enrolment_failed",
  "device_code_failed",
  "step_up_failed",
  "step_up_required",
  "passkey_registration_failed",
  "passkey_not_found",
  "last_passkey",
] as const;

export const ErrorCodeSchema = z.enum(ERROR_CODES);

export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

/**
 * An error response, `application/problem+json` (RFC 9457). `type` is `about:blank`: the `code`
 * identifies the error. `detail` never carries secrets or the reason a sign-in failed.
 */
export const ProblemDetailsSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int().min(400).max(599),
  code: ErrorCodeSchema,
  detail: z.string().optional(),
});

export type ProblemDetails = z.infer<typeof ProblemDetailsSchema>;
