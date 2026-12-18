import { describe, expect, it } from "vitest";
import { deviceCodeMatches, generateDeviceCode, hashDeviceCode } from "./device-codes";

const SECRET = "test-admin-code-secret-0123456789abcdef";
const ADMIN = "0193a1b2-0000-7000-8000-000000000001";
const OTHER_ADMIN = "0193a1b2-0000-7000-8000-000000000002";

describe("device codes", () => {
  it("are six digits, leading zeros kept", () => {
    for (let index = 0; index < 200; index += 1) {
      expect(generateDeviceCode()).toMatch(/^\d{6}$/);
    }
  });

  it("are stored as an HMAC that needs the secret and is bound to the admin", () => {
    const hash = hashDeviceCode(SECRET, ADMIN, "012345");
    expect(hash).toHaveLength(32);
    expect(deviceCodeMatches(SECRET, ADMIN, "012345", hash)).toBe(true);
    expect(deviceCodeMatches(SECRET, ADMIN, "012346", hash)).toBe(false);
    expect(deviceCodeMatches(SECRET, OTHER_ADMIN, "012345", hash)).toBe(false);
    expect(deviceCodeMatches(`${SECRET}-rotated`, ADMIN, "012345", hash)).toBe(false);
  });

  it("never match a stored value of another length", () => {
    expect(deviceCodeMatches(SECRET, ADMIN, "012345", new Uint8Array(16))).toBe(false);
  });
});
