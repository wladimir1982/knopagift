// Session and enrolment tokens (ADR-0006; The Copenhagen Book, "Sessions"). A token is
// `<row id>.<secret>`: the row is looked up by its id, then the SHA-256 hash of the secret is compared
// with the stored hash in constant time. The secret never reaches the database, and a lookup can
// never be timed to guess it.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** 256 bits from the operating system's CSPRNG; ADR-0006 asks for at least 128. */
const SECRET_BYTES = 32;
/** Base64url of 32 bytes, without padding. */
const SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface GeneratedSecret {
  /** Goes to the client, inside the token. Never stored or logged. */
  secret: string;
  /** Stored in the database. */
  hash: Buffer;
}

export interface ParsedToken {
  id: string;
  secret: string;
}

export function generateSecret(): GeneratedSecret {
  const secret = randomBytes(SECRET_BYTES).toString("base64url");
  return { secret, hash: hashSecret(secret) };
}

export function hashSecret(secret: string): Buffer {
  return createHash("sha256").update(secret, "utf8").digest();
}

export function formatToken(id: string, secret: string): string {
  return `${id}.${secret}`;
}

/** Splits a token into row id and secret; null when it is not shaped like one of ours. */
export function parseToken(token: string): ParsedToken | null {
  const separator = token.indexOf(".");
  if (separator === -1) return null;
  const id = token.slice(0, separator).toLowerCase();
  const secret = token.slice(separator + 1);
  if (!UUID_PATTERN.test(id) || !SECRET_PATTERN.test(secret)) return null;
  return { id, secret };
}

/** Whether `secret` hashes to `storedHash`, compared in constant time. */
export function secretMatches(secret: string, storedHash: Uint8Array): boolean {
  const hash = hashSecret(secret);
  // Both are SHA-256 hashes; a stored value of another length is never equal (and the check
  // constraint in the schema prevents it), but timingSafeEqual would throw on it.
  if (storedHash.length !== hash.length) return false;
  return timingSafeEqual(hash, storedHash);
}
