// Which requests the admin guard handles (ADR-0004: `/v1/admin/*` is behind an admin session).
import { SetMetadata } from "@nestjs/common";

/** Metadata key of `@PublicAdminRoute()`. */
export const PUBLIC_ADMIN_ROUTE = "knopagift:public-admin-route";

/**
 * Opts one admin endpoint out of the session requirement: only the sign-in and enrolment
 * endpoints, which are how a session is obtained. The Origin check still applies. A test lists
 * every route that carries it (test/admin-auth-guard.e2e.test.ts).
 */
export const PublicAdminRoute = (): MethodDecorator => SetMetadata(PUBLIC_ADMIN_ROUTE, true);

const ADMIN_PREFIX = "/v1/admin";

/**
 * Whether a matched route pattern (Express `req.route.path`, such as `/v1/admin/auth/me`) belongs to
 * the admin surface. The pattern, not the request URL: Express routing ignores case and trailing
 * slashes, so `/V1/ADMIN/auth/me/` reaches the same handler and must be treated the same.
 */
export function isAdminRoutePath(routePath: string): boolean {
  const path = routePath.toLowerCase();
  return path === ADMIN_PREFIX || path.startsWith(`${ADMIN_PREFIX}/`);
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Anything but GET, HEAD and OPTIONS changes state and needs an allowed Origin (ADR-0006). */
export function isStateChanging(method: string): boolean {
  return !SAFE_METHODS.has(method.toUpperCase());
}

/** Exact match against the allowlist; a missing header, or the opaque origin `null`, never passes. */
export function isOriginAllowed(origin: string | undefined, allowed: readonly string[]): boolean {
  return origin !== undefined && origin !== "null" && allowed.includes(origin);
}
