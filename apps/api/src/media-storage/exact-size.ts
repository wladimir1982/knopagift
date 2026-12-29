import { Transform } from "node:stream";

export class MediaSizeMismatchError extends Error {
  override readonly name = "MediaSizeMismatchError";

  constructor(expected: number) {
    super(`The media body is not ${expected} bytes long`);
  }
}

/**
 * Passes a media body through and fails unless it is exactly this long. The chunk that completes
 * the size is held back until the source ends, so a body that is too long never looks complete to
 * the receiver.
 */
export function exactSize(expected: number): Transform {
  let received = 0;
  let last: Buffer | undefined;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      received += chunk.byteLength;
      if (received > expected) {
        callback(new MediaSizeMismatchError(expected));
      } else if (received === expected && chunk.byteLength > 0) {
        last = chunk;
        callback();
      } else {
        callback(null, chunk);
      }
    },
    flush(callback) {
      if (received === expected) callback(null, last);
      else callback(new MediaSizeMismatchError(expected));
    },
  });
}
