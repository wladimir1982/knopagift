// Media in S3-compatible object storage: Cloudflare R2 in production (ADR-0011). The bucket
// settings it relies on are in docs/media-storage.md.
import { Readable, pipeline } from "node:stream";
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  NoSuchKey,
  NotFound,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { exactSize } from "./exact-size";
import {
  MediaObjectNotFoundError,
  type MediaBody,
  type MediaBucket,
  type MediaObject,
  type MediaObjectInfo,
  type MediaObjectRef,
  type MediaStorage,
  type PresignPutOptions,
  type PresignedPut,
  type PutOptions,
} from "./media-storage";
import { assertMediaKey, assertPresignPutOptions } from "./validation";

export interface S3MediaStorageOptions {
  /** Such as `https://<account id>.r2.cloudflarestorage.com`. */
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** The real name of each bucket. */
  buckets: Record<MediaBucket, string>;
  /** Base URL of the public bucket, without a trailing slash: `https://media.knopagift.com`. */
  publicUrl: string;
}

/** Signed, so an upload with another type or length does not match the signature. */
const SIGNED_UPLOAD_HEADERS = new Set(["content-type", "content-length"]);

/**
 * The SDK waits forever by default. The socket timeout counts inactivity, not the whole transfer,
 * so it does not limit large videos.
 */
const TIMEOUTS = { connectionTimeout: 5_000, socketTimeout: 30_000 };

export class S3MediaStorage implements MediaStorage {
  private readonly client: S3Client;

  constructor(
    private readonly options: S3MediaStorageOptions,
    /** Tests answer requests themselves. */
    requestHandler: S3ClientConfig["requestHandler"] = TIMEOUTS,
  ) {
    this.client = new S3Client({
      // R2 has no regions; the SDK needs one for the signature.
      region: "auto",
      endpoint: options.endpoint,
      forcePathStyle: true,
      credentials: {
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
      },
      // By default the SDK signs a CRC32 of the body into every PUT. In a presigned URL that is the
      // checksum of an empty body, so a store that verifies it refuses the real upload.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
      requestHandler,
    });
  }

  async presignPut(ref: MediaObjectRef, options: PresignPutOptions): Promise<PresignedPut> {
    const target = this.target(ref);
    assertPresignPutOptions(options);
    const { contentType, size, expiresInSeconds } = options;
    const signingDate = new Date();
    const url = await getSignedUrl(
      this.client,
      new PutObjectCommand({ ...target, ContentType: contentType, ContentLength: size }),
      { expiresIn: expiresInSeconds, signingDate, signableHeaders: SIGNED_UPLOAD_HEADERS },
    );
    return {
      url,
      method: "PUT",
      headers: { "Content-Type": contentType },
      expiresAt: new Date(signingDate.getTime() + expiresInSeconds * 1000),
    };
  }

  async put(ref: MediaObjectRef, body: MediaBody, options: PutOptions): Promise<void> {
    if (body instanceof Uint8Array) {
      await this.client.send(this.putCommand(ref, body, body.byteLength, options));
      return;
    }
    // The SDK does not notice when the source fails or ends early: it would wait for the rest of
    // the declared length. So the request is aborted here, and the caller gets the real reason.
    const abort = new AbortController();
    const checked = exactSize(body.size);
    let bodyError: Error | undefined;
    pipeline(body.stream, checked, (error) => {
      if (!error) return;
      bodyError = error;
      abort.abort();
    });
    try {
      await this.client.send(this.putCommand(ref, checked, body.size, options), {
        abortSignal: abort.signal,
      });
    } catch (error) {
      throw bodyError ?? error;
    } finally {
      checked.destroy();
    }
  }

  async get(ref: MediaObjectRef): Promise<MediaObject> {
    return this.fetch(ref);
  }

  async readStart(ref: MediaObjectRef, length: number): Promise<Buffer> {
    if (!Number.isInteger(length) || length <= 0) throw new RangeError(`Invalid length ${length}`);
    const { stream } = await this.fetch(ref, `bytes=0-${length - 1}`);
    // A store that ignores the range answers with everything: stop reading, do not download it.
    const chunks: Buffer[] = [];
    let received = 0;
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      chunks.push(chunk);
      received += chunk.length;
      if (received >= length) break;
    }
    return Buffer.concat(chunks).subarray(0, length);
  }

  private async fetch(ref: MediaObjectRef, range?: string): Promise<MediaObject> {
    const target = this.target(ref);
    let body: unknown;
    try {
      const output = await this.client.send(new GetObjectCommand({ ...target, Range: range }));
      body = output.Body;
      // Node's HTTP handler always answers with a Readable; the SDK type also covers browsers.
      if (!(output.Body instanceof Readable)) {
        throw new TypeError(`Unexpected body of ${ref.bucket}/${ref.key}`);
      }
      return { ...objectInfo(ref, output), stream: output.Body };
    } catch (error) {
      // Not handed to the caller: release the connection.
      if (body instanceof Readable) body.destroy();
      if (error instanceof NoSuchKey) throw new MediaObjectNotFoundError(ref, { cause: error });
      throw error;
    }
  }

  async head(ref: MediaObjectRef): Promise<MediaObjectInfo | undefined> {
    const target = this.target(ref);
    try {
      return objectInfo(ref, await this.client.send(new HeadObjectCommand(target)));
    } catch (error) {
      if (error instanceof NotFound) return undefined;
      throw error;
    }
  }

  async delete(ref: MediaObjectRef): Promise<void> {
    await this.client.send(new DeleteObjectCommand(this.target(ref)));
  }

  async copy(from: MediaObjectRef, to: MediaObjectRef): Promise<void> {
    const source = this.target(from);
    const target = this.target(to);
    try {
      // S3 copies the content type and cache control with the object. Valid keys need no encoding.
      await this.client.send(
        new CopyObjectCommand({ ...target, CopySource: `${source.Bucket}/${source.Key}` }),
      );
    } catch (error) {
      // CopyObject does not declare NoSuchKey, so the SDK only sets the name.
      if (error instanceof Error && error.name === "NoSuchKey") {
        throw new MediaObjectNotFoundError(from, { cause: error });
      }
      throw error;
    }
  }

  publicUrl(key: string): string {
    assertMediaKey(key);
    return `${this.options.publicUrl}/${key}`;
  }

  private putCommand(
    ref: MediaObjectRef,
    body: Uint8Array | Readable,
    size: number,
    options: PutOptions,
  ): PutObjectCommand {
    return new PutObjectCommand({
      ...this.target(ref),
      Body: body,
      ContentLength: size,
      ContentType: options.contentType,
      CacheControl: options.cacheControl,
    });
  }

  private target({ bucket, key }: MediaObjectRef): { Bucket: string; Key: string } {
    assertMediaKey(key);
    return { Bucket: this.options.buckets[bucket], Key: key };
  }
}

function objectInfo(
  ref: MediaObjectRef,
  output: { ContentLength?: number; ContentType?: string; CacheControl?: string },
): MediaObjectInfo {
  // Callers check sizes with this: a missing length must never look like an empty object.
  if (output.ContentLength === undefined) {
    throw new Error(`Storage did not report the size of ${ref.bucket}/${ref.key}`);
  }
  return {
    size: output.ContentLength,
    contentType: output.ContentType ?? "application/octet-stream",
    ...(output.CacheControl === undefined ? {} : { cacheControl: output.CacheControl }),
  };
}
