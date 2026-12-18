import { describe, expect, it } from "vitest";
import {
  AdminDeviceCodeVerifyRequestSchema,
  AdminEmailSchema,
  AdminPasskeyAssertionRequestSchema,
  PasskeyLabelSchema,
  ProblemDetailsSchema,
} from "./index.js";

const assertion = {
  id: "AQID",
  rawId: "AQID",
  type: "public-key",
  response: { clientDataJSON: "e30", authenticatorData: "AA", signature: "AA" },
  clientExtensionResults: {},
};

describe("admin auth contracts", () => {
  it("normalises an admin e-mail to trimmed lower case", () => {
    expect(AdminEmailSchema.parse("  Anastasiia@Example.COM ")).toBe("anastasiia@example.com");
    expect(AdminEmailSchema.safeParse("not an e-mail").success).toBe(false);
  });

  it("trims passkey labels and rejects empty or long ones", () => {
    expect(PasskeyLabelSchema.parse("  Phone ")).toBe("Phone");
    expect(PasskeyLabelSchema.safeParse("   ").success).toBe(false);
    expect(PasskeyLabelSchema.safeParse("x".repeat(65)).success).toBe(false);
  });

  it("rejects passkey labels that could forge lines or reorder text in an e-mail", () => {
    expect(PasskeyLabelSchema.parse("Мамин iPad 👩‍👧")).toBe("Мамин iPad 👩‍👧");
    for (const label of ["Phone\n\nЦе були ви", "Pho\rne", "a\tb", "x\u2028y", "\u202Eenohp"]) {
      expect(PasskeyLabelSchema.safeParse(label).success).toBe(false);
    }
  });

  it("accepts a WebAuthn assertion in its JSON form", () => {
    expect(AdminPasskeyAssertionRequestSchema.safeParse({ credential: assertion }).success).toBe(
      true,
    );
  });

  it("accepts an ML-DSA-44 signature, the first algorithm offered to new passkeys", () => {
    const signature = "A".repeat(3227); // 2420 bytes
    const credential = { ...assertion, response: { ...assertion.response, signature } };
    expect(AdminPasskeyAssertionRequestSchema.safeParse({ credential }).success).toBe(true);
  });

  it("rejects WebAuthn values that are not base64url or are too large", () => {
    const notBase64Url = { ...assertion, id: "AQ+D/w==" };
    expect(AdminPasskeyAssertionRequestSchema.safeParse({ credential: notBase64Url }).success).toBe(
      false,
    );
    const huge = {
      ...assertion,
      response: { ...assertion.response, signature: "A".repeat(8193) },
    };
    expect(AdminPasskeyAssertionRequestSchema.safeParse({ credential: huge }).success).toBe(false);
  });

  it("accepts only a 6-digit device code, trimmed", () => {
    const email = "admin@example.test";
    expect(AdminDeviceCodeVerifyRequestSchema.parse({ email, code: " 012345 " }).code).toBe(
      "012345",
    );
    for (const code of ["12345", "1234567", "12a456", "123 456", ""]) {
      expect(AdminDeviceCodeVerifyRequestSchema.safeParse({ email, code }).success).toBe(false);
    }
  });

  it("describes errors as problem details with a known code", () => {
    const problem = {
      type: "about:blank",
      title: "Unauthorized",
      status: 401,
      code: "sign_in_failed",
    };
    expect(ProblemDetailsSchema.parse(problem)).toEqual(problem);
    expect(ProblemDetailsSchema.safeParse({ ...problem, code: "nope" }).success).toBe(false);
  });
});
