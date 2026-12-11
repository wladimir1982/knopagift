import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { formatToken, generateSecret, hashSecret, parseToken, secretMatches } from "./tokens";

const ID = "0193f7a0-0000-7000-8000-000000000001";

describe("tokens", () => {
  it("generates 256-bit base64url secrets that never repeat", () => {
    const secrets = new Set(Array.from({ length: 100 }, () => generateSecret().secret));
    expect(secrets.size).toBe(100);
    for (const secret of secrets) {
      expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(secret, "base64url")).toHaveLength(32);
    }
  });

  it("stores the SHA-256 hash of the secret, never the secret", () => {
    const { secret, hash } = generateSecret();
    expect(hash).toEqual(createHash("sha256").update(secret).digest());
    expect(hash.toString("utf8")).not.toContain(secret);
    expect(hashSecret(secret)).toEqual(hash);
  });

  it("matches a secret only against its own hash", () => {
    const { secret, hash } = generateSecret();
    expect(secretMatches(secret, hash)).toBe(true);
    expect(secretMatches(generateSecret().secret, hash)).toBe(false);
    // Off by one character.
    const tampered = `${secret.slice(0, -1)}${secret.endsWith("A") ? "B" : "A"}`;
    expect(secretMatches(tampered, hash)).toBe(false);
  });

  it("never throws on a stored hash of the wrong length", () => {
    const { secret, hash } = generateSecret();
    expect(secretMatches(secret, hash.subarray(0, 16))).toBe(false);
    expect(secretMatches(secret, new Uint8Array())).toBe(false);
  });

  it("round-trips a token through format and parse", () => {
    const { secret } = generateSecret();
    expect(parseToken(formatToken(ID, secret))).toEqual({ id: ID, secret });
  });

  it("rejects anything that is not shaped like a token", () => {
    const { secret } = generateSecret();
    for (const value of [
      "",
      secret,
      ID,
      `${ID}.`,
      `.${secret}`,
      `not-a-uuid.${secret}`,
      `${ID}.${secret}x`,
      `${ID}.${secret.slice(1)}`,
      `${ID}.${secret.slice(0, -1)}=`,
      `${ID}.${secret}.extra`,
      `${ID} .${secret}`,
    ]) {
      expect(parseToken(value), value).toBeNull();
    }
  });
});
