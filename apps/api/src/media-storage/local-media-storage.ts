// Media on the local disk, for development, tests and CI; refused in production (ADR-0011).
//   <directory>/<bucket>/objects/<key>       the file
//   <directory>/<bucket>/meta/<key>.json     its content type and cache control
//   <directory>/tmp/                         files being written
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  MediaObjectNotFoundError,
  type MediaBody,
  type MediaObject,
  type MediaObjectInfo,
  type MediaObjectRef,
  type MediaStorage,
  type PresignPutOptions,
  type PresignedPut,
  type PutOptions,
} from "./media-storage";
import { isUploadSignatureValid, signUpload, type SignedUpload } from "./upload-signature";
import { assertMediaKey, assertPresignPutOptions, bodySize } from "./validation";

/** Where the API serves the local adapter (local-media.controller.ts), under the /v1 prefix. */
export const LOCAL_MEDIA_ROUTE = "dev/media";

export interface LocalMediaStorageOptions {
  /** Absolute path; created on the first write. */
  directory: string;
  /** Origin of the API as the browser sees it, such as `http://localhost:4000`. */
  origin: string;
  /** Key of the HMAC that signs upload URLs. */
  secret: string;
}

export class MediaSizeMismatchError extends Error {
  override readonly name = "MediaSizeMismatchError";

  constructor(expected: number) {
    super(`The media body is not ${expected} bytes long`);
  }
}

export class LocalMediaStorage implements MediaStorage {
  constructor(private readonly options: LocalMediaStorageOptions) {}

  // async, so that invalid input rejects like in the S3 adapter instead of throwing.
  // eslint-disable-next-line @typescript-eslint/require-await
  async presignPut(ref: MediaObjectRef, options: PresignPutOptions): Promise<PresignedPut> {
    assertMediaKey(ref.key);
    assertPresignPutOptions(options);
    const { contentType, size, expiresInSeconds } = options;
    const expires = Date.now() + expiresInSeconds * 1000;
    const url = new URL(
      `/v1/${LOCAL_MEDIA_ROUTE}/uploads/${ref.bucket}/${ref.key}`,
      this.options.origin,
    );
    url.searchParams.set("contentType", contentType);
    url.searchParams.set("size", String(size));
    url.searchParams.set("expires", String(expires));
    url.searchParams.set(
      "signature",
      signUpload({ ...ref, contentType, size, expires }, this.options.secret),
    );
    return {
      url: url.href,
      method: "PUT",
      headers: { "Content-Type": contentType },
      expiresAt: new Date(expires),
    };
  }

  /** Whether an upload URL was issued by presignPut() and has not expired. */
  isUploadAllowed(upload: SignedUpload, signature: string): boolean {
    return (
      isUploadSignatureValid(upload, signature, this.options.secret) && Date.now() < upload.expires
    );
  }

  /** An object appears complete or not at all: it is written elsewhere, then renamed. */
  async put(ref: MediaObjectRef, body: MediaBody, options: PutOptions): Promise<void> {
    const objectPath = this.objectPath(ref);
    const metaPath = this.metaPath(ref);
    const tmpDirectory = join(this.options.directory, "tmp");
    const tmpObject = join(tmpDirectory, randomUUID());
    const tmpMeta = `${tmpObject}.json`;
    const { contentType, cacheControl } = options;
    await Promise.all(
      [tmpDirectory, dirname(objectPath), dirname(metaPath)].map((path) =>
        mkdir(path, { recursive: true }),
      ),
    );
    try {
      await pipeline(
        body instanceof Uint8Array ? Readable.from([body]) : body.stream,
        exactSize(bodySize(body)),
        createWriteStream(tmpObject, { flags: "wx" }),
      );
      await writeFile(tmpMeta, JSON.stringify({ contentType, cacheControl }));
      // The object last: it exists only once its metadata does.
      await rename(tmpMeta, metaPath);
      await rename(tmpObject, objectPath);
    } finally {
      await Promise.all([rm(tmpObject, { force: true }), rm(tmpMeta, { force: true })]);
    }
  }

  async get(ref: MediaObjectRef): Promise<MediaObject> {
    const info = await this.head(ref);
    if (!info) throw new MediaObjectNotFoundError(ref);
    const file = await open(this.objectPath(ref)).catch((error: unknown) => {
      throw isMissing(error) ? new MediaObjectNotFoundError(ref, { cause: error }) : error;
    });
    return { ...info, stream: file.createReadStream() };
  }

  async head(ref: MediaObjectRef): Promise<MediaObjectInfo | undefined> {
    const objectPath = this.objectPath(ref);
    try {
      const file = await stat(objectPath);
      if (!file.isFile()) return undefined;
      const meta = JSON.parse(await readFile(this.metaPath(ref), "utf8")) as PutOptions;
      return { size: file.size, ...meta };
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  }

  async delete(ref: MediaObjectRef): Promise<void> {
    const objectPath = this.objectPath(ref);
    await rm(objectPath, { force: true });
    await rm(this.metaPath(ref), { force: true });
  }

  async copy(from: MediaObjectRef, to: MediaObjectRef): Promise<void> {
    // Before opening the source, which put() would leave open if it refused the target.
    assertMediaKey(to.key);
    const { stream, size, contentType, cacheControl } = await this.get(from);
    await this.put(
      to,
      { stream, size },
      { contentType, ...(cacheControl === undefined ? {} : { cacheControl }) },
    );
  }

  publicUrl(key: string): string {
    assertMediaKey(key);
    return new URL(`/v1/${LOCAL_MEDIA_ROUTE}/public/${key}`, this.options.origin).href;
  }

  /** The folder of the public files, for the route that serves them. */
  get publicDirectory(): string {
    return this.objectsDirectory("media");
  }

  private objectsDirectory(bucket: string): string {
    return join(this.options.directory, bucket, "objects");
  }

  private objectPath({ bucket, key }: MediaObjectRef): string {
    assertMediaKey(key);
    return join(this.objectsDirectory(bucket), key);
  }

  private metaPath({ bucket, key }: MediaObjectRef): string {
    assertMediaKey(key);
    return join(this.options.directory, bucket, "meta", `${key}.json`);
  }
}

/** Passes the data through and fails unless it is exactly this long. */
function exactSize(expected: number): Transform {
  let received = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      received += chunk.byteLength;
      if (received > expected) callback(new MediaSizeMismatchError(expected));
      else callback(null, chunk);
    },
    flush(callback) {
      callback(received === expected ? null : new MediaSizeMismatchError(expected));
    },
  });
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}
