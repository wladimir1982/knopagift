// The admin session of a request, attached by AdminAuthGuard.
import { createParamDecorator, HttpStatus, type ExecutionContext } from "@nestjs/common";
import type { Request } from "express";
import { ProblemException } from "../http/problem";

export interface AdminSession {
  id: string;
  adminId: string;
  expiresAt: Date;
  stepUpAt: Date | null;
}

const SESSION = Symbol("adminSession");

type RequestWithSession = Request & { [SESSION]?: AdminSession };

export function attachAdminSession(request: Request, session: AdminSession): void {
  (request as RequestWithSession)[SESSION] = session;
}

export function getAdminSession(request: Request): AdminSession | undefined {
  return (request as RequestWithSession)[SESSION];
}

/**
 * The signed-in admin's session. Fails closed: a handler that asks for it on a route the guard did
 * not authenticate (a public route) answers 401 instead of running without a session.
 */
export const CurrentAdminSession = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AdminSession => {
    const session = getAdminSession(context.switchToHttp().getRequest<Request>());
    if (!session) throw new ProblemException(HttpStatus.UNAUTHORIZED, "unauthenticated");
    return session;
  },
);
