// Checks shared by the adapters, so that both accept exactly the same input.
import type { MediaBody, PresignPutOptions } from "./media-storage";

const MAX_KEY_LENGTH = 200;
/** Lower case only: Windows and macOS file systems do not tell `A` from `a`, S3 does. */
const KEY_SEGMENT = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/;
/** Device names Windows reserves, with any extension. */
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/;
const CONTENT_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;
/** The longest an S3 signature may live: seven days. */
const MAX_EXPIRY_SECONDS = 7 * 24 * 60 * 60;

export class InvalidMediaKeyError extends Error {
  override readonly name = "InvalidMediaKeyError";

  constructor(key: string) {
    super(`Invalid media key ${JSON.stringify(key)}`);
  }
}

/**
 * Keys are `/`-separated segments of `a-z 0-9 . _ -` that start and end with a letter or digit, so
 * a key needs no URL encoding and is always a path inside the storage folder, on Windows too.
 */
export function assertMediaKey(key: string): void {
  const valid =
    key.length <= MAX_KEY_LENGTH &&
    key.split("/").every((segment) => KEY_SEGMENT.test(segment) && !WINDOWS_DEVICE.test(segment));
  if (!valid) throw new InvalidMediaKeyError(key);
}

export function assertPresignPutOptions(options: PresignPutOptions): void {
  if (!CONTENT_TYPE.test(options.contentType)) {
    throw new RangeError(`Invalid content type ${JSON.stringify(options.contentType)}`);
  }
  if (!Number.isSafeInteger(options.size) || options.size <= 0) {
    throw new RangeError(`Invalid upload size ${options.size}`);
  }
  const { expiresInSeconds } = options;
  if (
    !Number.isInteger(expiresInSeconds) ||
    expiresInSeconds <= 0 ||
    expiresInSeconds > MAX_EXPIRY_SECONDS
  ) {
    throw new RangeError(`Invalid upload URL expiry ${expiresInSeconds}`);
  }
}

export function bodySize(body: MediaBody): number {
  return body instanceof Uint8Array ? body.byteLength : body.size;
}
