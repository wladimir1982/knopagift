// The media storage port (ADR-0011): the only way API and worker code reaches media files. Two
// adapters: S3MediaStorage (Cloudflare R2) and LocalMediaStorage (development, tests and CI).
import type { Readable } from "node:stream";

export const MEDIA_STORAGE = Symbol("MEDIA_STORAGE");

/**
 * `media` is public and cached by the CDN; `media-private` holds incoming uploads, masters and
 * originals and is never public. These are names in code: the real bucket names are configuration.
 */
export const MEDIA_BUCKETS = ["media", "media-private"] as const;
export type MediaBucket = (typeof MEDIA_BUCKETS)[number];

export interface MediaObjectRef {
  bucket: MediaBucket;
  /** Such as `p/<mediaId>/<hash>-960.avif`; see assertMediaKey for what is allowed. */
  key: string;
}

export interface MediaObjectInfo {
  /** Bytes. */
  size: number;
  contentType: string;
  cacheControl?: string;
}

export interface MediaObject extends MediaObjectInfo {
  /** Consume or destroy it: until then it holds a connection or an open file. */
  stream: Readable;
}

/** The size of a stream must be known up front: S3 refuses uploads without a length. */
export type MediaBody = Uint8Array | { stream: Readable; size: number };

export interface PutOptions {
  contentType: string;
  cacheControl?: string;
}

export interface PresignPutOptions {
  /** The exact type the uploader declared; the upload must send the same Content-Type. */
  contentType: string;
  /** The exact size in bytes the uploader declared. A PUT URL cannot express "at most". */
  size: number;
  expiresInSeconds: number;
}

export interface PresignedPut {
  url: string;
  method: "PUT";
  /** Headers the uploader must send. Content-Length is added by the browser itself. */
  headers: { "Content-Type": string };
  expiresAt: Date;
}

export interface MediaStorage {
  /**
   * A short-lived URL that lets a browser upload one object directly to storage.
   *
   * The declared type and size are signed, but this is NOT proof of what was uploaded: R2 does not
   * document that it enforces a signed Content-Length. The caller must check the limits before
   * asking for a URL, and verify the size and type with head() after the upload, before using the
   * object (the finalize endpoint, #73). The URL also stays usable until it expires, so the object
   * can be replaced after that check: copy it to a key that has no upload URL and check the copy.
   */
  presignPut(ref: MediaObjectRef, options: PresignPutOptions): Promise<PresignedPut>;
  /**
   * Writes an object, replacing an existing one. Rejects with MediaSizeMismatchError when a stream
   * is not as long as its declared size. Always consumes or destroys the stream.
   */
  put(ref: MediaObjectRef, body: MediaBody, options: PutOptions): Promise<void>;
  /** Rejects with MediaObjectNotFoundError when there is no such object. */
  get(ref: MediaObjectRef): Promise<MediaObject>;
  /**
   * The first `length` bytes, or the whole object when it is shorter, without reading the rest: to
   * tell a file's type by its content. Rejects with MediaObjectNotFoundError like get().
   */
  readStart(ref: MediaObjectRef, length: number): Promise<Buffer>;
  /**
   * Undefined when there is no such object. S3 answers the same for a bucket that does not exist, so
   * a wrong bucket name looks like a missing object here.
   */
  head(ref: MediaObjectRef): Promise<MediaObjectInfo | undefined>;
  /** Succeeds when the object is already gone. */
  delete(ref: MediaObjectRef): Promise<void>;
  /**
   * Copies an object with its content type and cache control, also between buckets. Rejects with
   * MediaObjectNotFoundError when there is no source.
   */
  copy(from: MediaObjectRef, to: MediaObjectRef): Promise<void>;
  /** The public URL of a key in the `media` bucket. Nothing in `media-private` has one. */
  publicUrl(key: string): string;
}

export class MediaObjectNotFoundError extends Error {
  override readonly name = "MediaObjectNotFoundError";

  constructor(ref: MediaObjectRef, options?: ErrorOptions) {
    super(`No media object ${ref.bucket}/${ref.key}`, options);
  }
}
