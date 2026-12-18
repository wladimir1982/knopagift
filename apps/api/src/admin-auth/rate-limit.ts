// Rate limits on the sign-in, enrolment and step-up endpoints (ADR-0006, sessions, rule 6), per IP
// and per account, with @nestjs/throttler.
//
// The counters live in the memory of the API process: correct while there is one API instance.
// Running several instances (ADR-0008) needs a shared store (Redis or PostgreSQL) first, otherwise
// every instance counts separately and the limits multiply.
import { applyDecorators, SetMetadata, UseGuards, type ExecutionContext } from "@nestjs/common";
import { ApiProblems } from "../http/problem-openapi";
import { ThrottlerGuard, type ThrottlerModuleOptions } from "@nestjs/throttler";
import type { Request } from "express";
import type { AdminAuthRateLimits } from "./admin-auth.options";
import { getAdminSession } from "./admin-session";
import { parseToken } from "./tokens";

/** How a rate-limited endpoint names the account a request is about; undefined when unknown. */
export type AccountKey = (request: Request) => string | undefined;

const ACCOUNT_KEY = "knopagift:rate-limit-account-key";

function accountKeyOf(context: ExecutionContext): string | undefined {
  // The metadata SetMetadata wrote; the throttler's callbacks get no Reflector.
  const accountKey = Reflect.getMetadata(ACCOUNT_KEY, context.getHandler()) as
    AccountKey | undefined;
  return accountKey?.(context.switchToHttp().getRequest<Request>());
}

/** Rate-limits an endpoint per IP and, when `accountKey` names one, per account. */
export function RateLimited(accountKey?: AccountKey): MethodDecorator {
  return accountKey
    ? applyDecorators(
        SetMetadata(ACCOUNT_KEY, accountKey),
        UseGuards(ThrottlerGuard),
        ApiProblems(429),
      )
    : applyDecorators(UseGuards(ThrottlerGuard), ApiProblems(429));
}

export function throttlerOptions(limits: AdminAuthRateLimits): ThrottlerModuleOptions {
  return {
    throttlers: [
      // `req.ip`: behind a proxy only correct with TRUST_PROXY set (src/config.ts).
      { name: "ip", limit: limits.ip.limit, ttl: limits.ip.ttlMs },
      {
        name: "account",
        limit: limits.account.limit,
        ttl: limits.account.ttlMs,
        skipIf: (context) => accountKeyOf(context) === undefined,
        getTracker: (_request, context) => accountKeyOf(context) ?? "",
      },
    ],
  };
}

// Account keys. Request bodies are not validated yet when guards run: read them defensively.

function bodyField(request: Request, ...path: string[]): unknown {
  let value: unknown = request.body;
  for (const key of path) {
    if (typeof value !== "object" || value === null) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

/** The enrolment link (its token's id). */
export const enrolmentAccount: AccountKey = (request) => {
  const token = bodyField(request, "token");
  const parsed = typeof token === "string" ? parseToken(token) : null;
  return parsed ? `enrolment:${parsed.id}` : undefined;
};

/** The e-mail address a device code is asked for or entered with, normalised like the schema. */
export const emailAccount: AccountKey = (request) => {
  const email = bodyField(request, "email");
  if (typeof email !== "string") return undefined;
  const normalised = email.trim().toLowerCase();
  return normalised.length > 0 && normalised.length <= 254 ? `email:${normalised}` : undefined;
};

/** The ticket a correct device code was exchanged for (its id). */
export const deviceTicketAccount: AccountKey = (request) => {
  const ticket = bodyField(request, "ticket");
  const parsed = typeof ticket === "string" ? parseToken(ticket) : null;
  return parsed ? `device-ticket:${parsed.id}` : undefined;
};

/** The passkey that answers a sign-in. */
export const credentialAccount: AccountKey = (request) => {
  const id = bodyField(request, "credential", "id");
  return typeof id === "string" && id.length > 0 && id.length <= 1366
    ? `credential:${id}`
    : undefined;
};

/** The signed-in admin. */
export const sessionAccount: AccountKey = (request) => {
  const session = getAdminSession(request);
  return session ? `admin:${session.adminId}` : undefined;
};
