// Signs the upload URLs of the local adapter, as S3 signs its own: whoever has the URL may upload
// that one object, of that type and size, until it expires.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { MediaObjectRef } from "./media-storage";

export interface SignedUpload extends MediaObjectRef {
  contentType: string;
  size: number;
  /** Unix time in milliseconds. */
  expires: number;
}

export function signUpload(upload: SignedUpload, secret: string): string {
  const { bucket, key, contentType, size, expires } = upload;
  // JSON, so no two different uploads can produce the same text.
  const payload = JSON.stringify(["PUT", bucket, key, contentType, size, expires]);
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function isUploadSignatureValid(
  upload: SignedUpload,
  signature: string,
  secret: string,
): boolean {
  const expected = Buffer.from(signUpload(upload, secret));
  const actual = Buffer.from(signature);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
