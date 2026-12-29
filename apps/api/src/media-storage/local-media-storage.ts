// Media on the local disk, for development, tests and CI; refused in production (ADR-0011).
//   <directory>/<bucket>/keys/<key>.json   type, cache control and the name of the file
//   <directory>/<bucket>/files/<uuid>      the content; never changed once written
//   <directory>/tmp/                       descriptions being written
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import {
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
  type FileHandle,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout } from "node:timers/promises";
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

/** What keys/<key>.json contains. */
interface StoredKey extends PutOptions {
  file: string;
}

/** An object and where its content is, for sendFile. */
export interface LocalMediaFile extends MediaObjectInfo {
  directory: string;
  file: string;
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

  /**
   * The rename of the description is the single step that creates or replaces an object, so readers
   * see the old object or the new one, never a mix.
   */
  async put(ref: MediaObjectRef, body: MediaBody, options: PutOptions): Promise<void> {
    const source = body instanceof Uint8Array ? Readable.from([body]) : body.stream;
    const file = randomUUID();
    const path = join(this.filesDirectory(ref.bucket), file);
    const tmpDirectory = join(this.options.directory, "tmp");
    const tmpDescription = join(tmpDirectory, `${file}.json`);
    const { contentType, cacheControl } = options;
    let replaced: StoredKey | undefined;
    try {
      const descriptionPath = this.descriptionPath(ref);
      for (const directory of [tmpDirectory, dirname(path), dirname(descriptionPath)]) {
        await mkdir(directory, { recursive: true });
      }
      await pipeline(source, exactSize(bodySize(body)), createWriteStream(path, { flags: "wx" }));
      const description: StoredKey = {
        file,
        contentType,
        ...(cacheControl === undefined ? {} : { cacheControl }),
      };
      await writeFile(tmpDescription, JSON.stringify(description));
      replaced = await this.describe(ref);
      await renameOver(tmpDescription, descriptionPath);
    } catch (error) {
      // The pipeline does this itself, but the failure may have come before it.
      source.destroy();
      await Promise.all([rm(path, { force: true }), rm(tmpDescription, { force: true })]);
      throw error;
    }
    if (replaced) await rm(join(this.filesDirectory(ref.bucket), replaced.file), { force: true });
  }

  async get(ref: MediaObjectRef): Promise<MediaObject> {
    const { handle, info } = await this.open(ref);
    return { ...info, stream: handle.createReadStream() };
  }

  async readStart(ref: MediaObjectRef, length: number): Promise<Buffer> {
    const { handle, info } = await this.open(ref);
    try {
      const size = Math.min(length, info.size);
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(size), 0, size, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  async head(ref: MediaObjectRef): Promise<MediaObjectInfo | undefined> {
    const found = await this.find(ref);
    if (!found) return undefined;
    const { directory: _directory, file: _file, ...info } = found;
    return info;
  }

  async delete(ref: MediaObjectRef): Promise<void> {
    const description = await this.describe(ref);
    if (!description) return;
    await rm(this.descriptionPath(ref), { force: true });
    await rm(join(this.filesDirectory(ref.bucket), description.file), { force: true });
  }

  async copy(from: MediaObjectRef, to: MediaObjectRef): Promise<void> {
    const { stream, size, contentType, cacheControl } = await this.get(from);
    // put() destroys the stream when it fails.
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

  /** An object with the location of its content; undefined when there is none. */
  async find(ref: MediaObjectRef): Promise<LocalMediaFile | undefined> {
    const description = await this.describe(ref);
    if (!description) return undefined;
    const directory = this.filesDirectory(ref.bucket);
    try {
      const { size } = await stat(join(directory, description.file));
      return { ...description, size, directory };
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  }

  private async open(ref: MediaObjectRef): Promise<{ handle: FileHandle; info: MediaObjectInfo }> {
    const found = await this.find(ref);
    if (!found) throw new MediaObjectNotFoundError(ref);
    const { directory, file, ...info } = found;
    const handle = await open(join(directory, file)).catch((error: unknown) => {
      throw isMissing(error) ? new MediaObjectNotFoundError(ref, { cause: error }) : error;
    });
    return { handle, info };
  }

  private async describe(ref: MediaObjectRef): Promise<StoredKey | undefined> {
    const path = this.descriptionPath(ref);
    try {
      return JSON.parse(await readFile(path, "utf8")) as StoredKey;
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  }

  private filesDirectory(bucket: MediaBucket): string {
    return join(this.options.directory, bucket, "files");
  }

  private descriptionPath({ bucket, key }: MediaObjectRef): string {
    assertMediaKey(key);
    return join(this.options.directory, bucket, "keys", `${key}.json`);
  }
}

/** Windows refuses to replace a file while someone reads it; descriptions are read in an instant. */
async function renameOver(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      if (attempt === 10 || !["EPERM", "EACCES", "EBUSY"].includes(code)) throw error;
      await setTimeout(20);
    }
  }
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}
