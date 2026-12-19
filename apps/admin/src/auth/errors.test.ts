import { ERROR_CODES } from "@knopagift/contracts";
import { describe, expect, it } from "vitest";
import { ApiError } from "../api";
import { messages } from "../i18n/messages";
import { errorCode, errorMessage, isUnauthenticated } from "./errors";
import { PasskeyError } from "./passkeys";

function apiError(status: number, code: string) {
  return new ApiError(status, { type: "about:blank", title: code, status, code }, "/v1/test");
}

describe("errorMessage", () => {
  it.each(ERROR_CODES)("has a message for the API code %s", (code) => {
    expect(errorMessage(apiError(400, code))).toBe(messages.errors.api[code]);
    expect(messages.errors.api[code]).toBeTruthy();
  });

  it("falls back to the server error for an answer without a known code", () => {
    expect(errorMessage(new ApiError(502, "<html>Bad gateway</html>", "/v1/test"))).toBe(
      messages.errors.api.internal_error,
    );
    expect(errorMessage(apiError(400, "a_code_from_the_future"))).toBe(
      messages.errors.api.internal_error,
    );
  });

  it("explains a lost connection, a passkey problem and anything else", () => {
    expect(errorMessage(new TypeError("Failed to fetch"))).toBe(messages.errors.network);
    expect(errorMessage(new PasskeyError("cancelled"))).toBe(messages.errors.passkey.cancelled);
    expect(errorMessage(new Error("bug"))).toBe(messages.errors.unexpected);
  });
});

describe("isUnauthenticated", () => {
  it("is about the session only, not about a refused passkey", () => {
    expect(isUnauthenticated(apiError(401, "unauthenticated"))).toBe(true);
    expect(isUnauthenticated(apiError(401, "sign_in_failed"))).toBe(false);
    expect(isUnauthenticated(new TypeError("Failed to fetch"))).toBe(false);
    expect(errorCode(new Error("bug"))).toBeUndefined();
  });
});
