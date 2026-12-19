// Turns any failure of a request or a passkey prompt into a Ukrainian message.
import { ProblemDetailsSchema, type ErrorCode } from "@knopagift/contracts";
import { ApiError } from "../api";
import { messages } from "../i18n/messages";
import { PasskeyError } from "./passkeys";

// Typed as a record over ErrorCode, so a new code in the contracts fails the type check here.
const apiMessages: Record<ErrorCode, string> = messages.errors.api;

/** The machine-readable code of an API error (RFC 9457 body), if it has one. */
export function errorCode(error: unknown): ErrorCode | undefined {
  if (!(error instanceof ApiError)) return undefined;
  const problem = ProblemDetailsSchema.safeParse(error.body);
  return problem.success ? problem.data.code : undefined;
}

/** The session is missing, expired or revoked. A refused passkey is also a 401, but not this. */
export function isUnauthenticated(error: unknown): boolean {
  return errorCode(error) === "unauthenticated";
}

export function errorMessage(error: unknown): string {
  if (error instanceof PasskeyError) return messages.errors.passkey[error.reason];
  if (error instanceof ApiError) return apiMessages[errorCode(error) ?? "internal_error"];
  // `fetch` rejects with a TypeError when no answer arrives: offline, DNS, or the API is down.
  if (error instanceof TypeError) return messages.errors.network;
  return messages.errors.unexpected;
}
