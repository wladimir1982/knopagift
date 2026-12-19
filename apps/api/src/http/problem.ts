// Errors as RFC 9457 problem details with a stable `code` (ADR-0004, rule 3).
import type { ErrorCode, ProblemDetails } from "@knopagift/contracts";
import { STATUS_CODES } from "node:http";
import {
  ArgumentsHost,
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ExceptionFilter,
} from "@nestjs/common";
import { ThrottlerException } from "@nestjs/throttler";
import type { Response } from "express";
import { ZodValidationException } from "nestjs-zod";

/** An error with a contract code. Throw it from services and guards. */
export class ProblemException extends HttpException {
  constructor(
    status: HttpStatus,
    readonly code: ErrorCode,
    readonly detail?: string,
    /** The fields behind the error, as paths (ProblemDetailsSchema in packages/contracts). */
    readonly fields?: readonly string[],
  ) {
    super(detail ?? STATUS_CODES[status] ?? "Error", status);
  }
}

/** Codes for errors that do not carry one: Nest's own exceptions and body-parser errors. */
const CODE_BY_STATUS: Partial<Record<number, ErrorCode>> = {
  [HttpStatus.UNAUTHORIZED]: "unauthenticated",
  [HttpStatus.FORBIDDEN]: "forbidden",
  [HttpStatus.NOT_FOUND]: "not_found",
  [HttpStatus.CONFLICT]: "conflict",
  [HttpStatus.PAYLOAD_TOO_LARGE]: "payload_too_large",
  [HttpStatus.TOO_MANY_REQUESTS]: "rate_limited",
};

/** An error from Express middleware (http-errors, as body-parser throws them). */
interface ClientHttpError {
  status: number;
  expose: true;
}

function isClientHttpError(error: unknown): error is ClientHttpError {
  if (typeof error !== "object" || error === null) return false;
  const { status, expose } = error as { status?: unknown; expose?: unknown };
  return typeof status === "number" && status >= 400 && status < 500 && expose === true;
}

export function toProblem(error: unknown): ProblemDetails {
  let status: number = HttpStatus.INTERNAL_SERVER_ERROR;
  let code: ErrorCode = "internal_error";
  let detail: string | undefined;
  let fields: readonly string[] | undefined;

  if (error instanceof ProblemException) {
    status = error.getStatus();
    code = error.code;
    detail = error.detail;
    fields = error.fields;
  } else if (error instanceof ZodValidationException) {
    status = HttpStatus.BAD_REQUEST;
    code = "validation_failed";
  } else if (error instanceof ThrottlerException) {
    status = HttpStatus.TOO_MANY_REQUESTS;
    code = "rate_limited";
  } else if (error instanceof HttpException || isClientHttpError(error)) {
    status = error instanceof HttpException ? error.getStatus() : error.status;
    code = CODE_BY_STATUS[status] ?? (status >= 500 ? "internal_error" : "bad_request");
  }

  return {
    type: "about:blank",
    title: STATUS_CODES[status] ?? "Error",
    status,
    code,
    ...(detail === undefined ? {} : { detail }),
    ...(fields === undefined ? {} : { fields: [...fields] }),
  };
}

/**
 * Turns every error into `application/problem+json`. Server errors are logged with their stack and
 * answered without details; client errors are answered as they are.
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger("Http");

  catch(error: unknown, host: ArgumentsHost): void {
    const problem = toProblem(error);
    if (problem.status >= 500) {
      this.logger.error(
        error instanceof Error
          ? (error.stack ?? error.message)
          : `Non-error thrown: ${String(error)}`,
      );
    }
    const response = host.switchToHttp().getResponse<Response>();
    if (response.headersSent) return;
    response.status(problem.status).type("application/problem+json").json(problem);
  }
}
