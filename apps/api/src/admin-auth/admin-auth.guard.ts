// The global guard of the admin surface (ADR-0004, ADR-0006). For every route under /v1/admin:
//  1. a state-changing request must carry an Origin from the allowlist (CSRF defence with
//     SameSite=Strict), public sign-in routes included;
//  2. a valid session cookie is required, except on routes marked @PublicAdminRoute().
// Other surfaces (/v1/public, /v1/account, /v1/webhooks) are not touched: /v1/account gets its own
// guard and Origin allowlist in E4.
import {
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request, Response } from "express";
import { ProblemException } from "../http/problem";
import { ADMIN_AUTH_OPTIONS, type AdminAuthOptions } from "./admin-auth.options";
import {
  PUBLIC_ADMIN_ROUTE,
  isAdminRoutePath,
  isOriginAllowed,
  isStateChanging,
} from "./admin-routes";
import { attachAdminSession } from "./admin-session";
import { AdminSessionsService } from "./admin-sessions.service";
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_COOKIE_FLAGS,
  readSessionToken,
  sessionCookieOptions,
} from "./session-cookie";

/** The route pattern Express matched, e.g. `/v1/admin/auth/passkeys/:id`. */
function matchedRoutePath(request: Request): string | undefined {
  const route = request.route as { path?: unknown } | undefined;
  return typeof route?.path === "string" ? route.path : undefined;
}

@Injectable()
export class AdminAuthGuard implements CanActivate {
  private readonly logger = new Logger("AdminAuth");

  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: AdminSessionsService,
    @Inject(ADMIN_AUTH_OPTIONS) private readonly options: AdminAuthOptions,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== "http") return true;
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    // A guard only runs for a matched handler, so the pattern is always there; the URL is the
    // fallback that keeps this fail-closed if it ever is not.
    if (!isAdminRoutePath(matchedRoutePath(request) ?? request.path)) return true;

    // Admin answers are personal: never cached by a browser or a proxy, errors included.
    response.setHeader("Cache-Control", "no-store");

    if (
      isStateChanging(request.method) &&
      !isOriginAllowed(request.headers.origin, this.options.origins)
    ) {
      this.logger.warn(
        `origin rejected method=${request.method} origin=${JSON.stringify(request.headers.origin ?? null)} ip=${request.ip}`,
      );
      throw new ProblemException(HttpStatus.FORBIDDEN, "origin_not_allowed");
    }

    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(PUBLIC_ADMIN_ROUTE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic === true) return true;

    const token = readSessionToken(request.headers.cookie);
    if (!token) throw new ProblemException(HttpStatus.UNAUTHORIZED, "unauthenticated");

    const now = new Date();
    const authenticated = await this.sessions.authenticate(token, now);
    if (!authenticated) {
      response.clearCookie(ADMIN_SESSION_COOKIE, ADMIN_SESSION_COOKIE_FLAGS);
      throw new ProblemException(HttpStatus.UNAUTHORIZED, "unauthenticated");
    }
    if (authenticated.extendedTo) {
      response.cookie(
        ADMIN_SESSION_COOKIE,
        token,
        sessionCookieOptions(authenticated.extendedTo, now),
      );
    }
    attachAdminSession(request, authenticated.session);
    return true;
  }
}
