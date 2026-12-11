// The admin session cookie (ADR-0006, sessions, rule 3). The flags are the same in every
// environment: browsers accept `Secure` and `__Host-` cookies from http://localhost, so local
// development never needs weaker ones (README, "Admin sign-in locally").
import type { CookieOptions } from "express";

/**
 * `__Host-`: the browser accepts the cookie only with `Secure`, `Path=/` and no `Domain`, so no
 * other subdomain can set or overwrite it.
 */
export const ADMIN_SESSION_COOKIE = "__Host-kg_admin";

/** Flags of the cookie; `Max-Age` and `Expires` are added when it is set. */
export const ADMIN_SESSION_COOKIE_FLAGS = {
  httpOnly: true,
  secure: true,
  sameSite: "strict",
  path: "/",
} as const satisfies CookieOptions;

/** Options for setting the cookie until the session expires. */
export function sessionCookieOptions(expiresAt: Date, now: Date): CookieOptions {
  return {
    ...ADMIN_SESSION_COOKIE_FLAGS,
    maxAge: Math.max(0, expiresAt.getTime() - now.getTime()),
  };
}

/**
 * The session token from a `Cookie` request header, or undefined. With several cookies of that
 * name the first is used; values are never URL-decoded (tokens are base64url and a dot).
 */
export function readSessionToken(cookieHeader: string | undefined): string | undefined {
  if (!cookieHeader) return undefined;
  for (const pair of cookieHeader.split(";")) {
    const separator = pair.indexOf("=");
    if (separator === -1) continue;
    if (pair.slice(0, separator).trim() !== ADMIN_SESSION_COOKIE) continue;
    const value = pair.slice(separator + 1).trim();
    return value === "" ? undefined : value;
  }
  return undefined;
}
