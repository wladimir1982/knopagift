import type { Request } from "express";
import type { RequestContext } from "./admin-auth.service";
import { readSessionToken } from "./session-cookie";

/** Who is asking, for the security log, the session list and session rotation. */
export function requestContext(request: Request): RequestContext {
  return {
    // `req.ip` honours TRUST_PROXY (src/config.ts).
    ip: request.ip ?? "unknown",
    userAgent: request.headers["user-agent"],
    existingSessionToken: readSessionToken(request.headers.cookie),
  };
}
