// Turns any failure of a request or a passkey prompt into a Ukrainian message.
import type { ErrorCode } from "@knopagift/contracts";
import { ApiError } from "../api";
import { messages } from "../i18n/messages";
import { PasskeyError } from "./passkeys";

// Typed as a record over ErrorCode, so a new code in the contracts fails the type check here.
const apiMessages: Record<ErrorCode, string> = messages.errors.api;

function isErrorCode(code: unknown): code is ErrorCode {
  return typeof code === "string" && Object.hasOwn(apiMessages, code);
}

/**
 * The machine-readable code of an API error (RFC 9457 body), if it has one. Checked by hand: this is
 * start-up code, and `ProblemDetailsSchema` would bring Zod with it.
 */
export function errorCode(error: unknown): ErrorCode | undefined {
  if (!(error instanceof ApiError)) return undefined;
  const { body } = error;
  if (typeof body !== "object" || body === null || !("code" in body)) return undefined;
  return isErrorCode(body.code) ? body.code : undefined;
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
