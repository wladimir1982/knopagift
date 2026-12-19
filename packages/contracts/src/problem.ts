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
  // Admin catalog (#54)
  "stale_version",
  "order_outdated",
  "slug_taken",
  "sku_taken",
  "category_not_found",
  "category_parent_invalid",
  "category_in_use",
  "collection_not_found",
  "collection_in_use",
  "product_not_publishable",
  "product_status_conflict",
  "product_archived",
  "product_has_stock_history",
  "last_variant",
  "stock_not_tracked",
  "not_enough_stock",
  "one_of_a_kind_limit",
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
  /**
   * The fields behind the error, as paths in the entity (an RFC 9457 extension member): with
   * `product_not_publishable` everything still missing, such as `translations.pl.name`,
   * `categoryId` or `variants.<variant id>.price`; with `one_of_a_kind_limit` what to fix: `variants`
   * (more than one) or `variants.<variant id>.stock` (more than one unit); with `slug_taken` the
   * slug, such as `translations.en.slug`.
   */
  fields: z.array(z.string()).optional(),
});

export type ProblemDetails = z.infer<typeof ProblemDetailsSchema>;
