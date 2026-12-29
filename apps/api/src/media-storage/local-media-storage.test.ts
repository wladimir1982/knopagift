import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MediaSizeMismatchError } from "./exact-size";
import { LocalMediaStorage } from "./local-media-storage";
import { MediaObjectNotFoundError, type MediaObjectRef } from "./media-storage";
import type { SignedUpload } from "./upload-signature";
import { InvalidMediaKeyError } from "./validation";

const REF: MediaObjectRef = { bucket: "media-private", key: "incoming/test-1" };
const DATA = Buffer.from("not really an image");
const PNG = { contentType: "image/png" };

let directory: string;
let storage: LocalMediaStorage;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "knopagift-media-"));
  storage = new LocalMediaStorage({
    directory,
    origin: "http://localhost:4000",
    secret: "test-only-secret",
  });
});

afterEach(async () => {
  vi.useRealTimers();
  await rm(directory, { recursive: true, force: true });
});

/** Content files in the private bucket and anything left in tmp/. */
async function storedFiles(): Promise<string[]> {
  return [
    ...(await readdir(join(directory, "tmp"))),
    ...(await readdir(join(directory, "media-private", "files"))),
  ];
}

describe("objects", () => {
  it("are read back with their type and cache control", async () => {
    await storage.put(REF, DATA, { ...PNG, cacheControl: "public, max-age=60" });
    const info = {
      size: DATA.length,
      contentType: "image/png",
      cacheControl: "public, max-age=60",
    };
    expect(await storage.head(REF)).toEqual(info);
    const { stream, ...rest } = await storage.get(REF);
    expect(await buffer(stream)).toEqual(DATA);
    expect(rest).toEqual(info);
  });

  it("can be written from a stream and replaced", async () => {
    await storage.put(REF, Buffer.from("old"), { contentType: "image/webp" });
    await storage.put(REF, { stream: Readable.from([DATA]), size: DATA.length }, PNG);
    const { stream, contentType } = await storage.get(REF);
    expect(await buffer(stream)).toEqual(DATA);
    expect(contentType).toBe("image/png");
  });

  it.each([DATA.length - 1, DATA.length + 1])(
    "are not stored when the stream is not the declared %i bytes",
    async (size) => {
      await expect(storage.put(REF, { stream: Readable.from([DATA]), size }, PNG)).rejects.toThrow(
        MediaSizeMismatchError,
      );
      expect(await storage.head(REF)).toBeUndefined();
      expect(await storedFiles()).toEqual([]);
    },
  );

  it("can be replaced while they are read; the reader keeps the old content", async () => {
    await storage.put(REF, DATA, PNG);
    const old = await storage.get(REF);
    await storage.put(REF, Buffer.from("new"), { contentType: "image/webp" });
    expect(await storage.head(REF)).toEqual({ size: 3, contentType: "image/webp" });
    expect(await buffer(old.stream)).toEqual(DATA);
    expect(await storedFiles()).toHaveLength(1);
  });

  it("may have a key that continues another one, as in S3", async () => {
    await storage.put(REF, DATA, PNG);
    const nested: MediaObjectRef = { ...REF, key: `${REF.key}/frame` };
    await storage.put(nested, DATA, PNG);
    expect(await storage.head(REF)).toBeDefined();
    expect(await storage.head(nested)).toBeDefined();
  });

  it("release the source stream when it is refused before being read", async () => {
    const stream = Readable.from([DATA]);
    await expect(
      storage.put({ ...REF, key: "../x" }, { stream, size: DATA.length }, PNG),
    ).rejects.toThrow(InvalidMediaKeyError);
    expect(stream.destroyed).toBe(true);
  });

  it("that are missing: head is undefined, get and copy reject, delete succeeds", async () => {
    expect(await storage.head(REF)).toBeUndefined();
    await expect(storage.get(REF)).rejects.toThrow(MediaObjectNotFoundError);
    await expect(storage.copy(REF, { bucket: "media", key: "a" })).rejects.toThrow(
      MediaObjectNotFoundError,
    );
    await expect(storage.delete(REF)).resolves.toBeUndefined();
  });

  it("are read from the start, up to a length", async () => {
    await storage.put(REF, DATA, PNG);
    expect(await storage.readStart(REF, 3)).toEqual(DATA.subarray(0, 3));
    expect(await storage.readStart(REF, 1000)).toEqual(DATA);
    await expect(storage.readStart({ ...REF, key: "missing" }, 3)).rejects.toThrow(
      MediaObjectNotFoundError,
    );
  });

  it("are deleted", async () => {
    await storage.put(REF, DATA, PNG);
    await storage.delete(REF);
    expect(await storage.head(REF)).toBeUndefined();
    expect(await storedFiles()).toEqual([]);
  });

  it("are copied between buckets, and the buckets are separate", async () => {
    await storage.put(REF, DATA, PNG);
    expect(await storage.head({ ...REF, bucket: "media" })).toBeUndefined();
    const target: MediaObjectRef = { bucket: "media", key: "p/test-1/copy.png" };
    await storage.copy(REF, target);
    expect(await storage.head(target)).toEqual({ size: DATA.length, ...PNG });
    expect(await storage.head(REF)).toBeDefined();
  });

  it("refuse a key that leaves the folder", async () => {
    const outside: MediaObjectRef = { bucket: "media", key: "../../outside" };
    await expect(storage.put(outside, DATA, PNG)).rejects.toThrow(InvalidMediaKeyError);
    await expect(storage.head(outside)).rejects.toThrow(InvalidMediaKeyError);
    await expect(storage.get(outside)).rejects.toThrow(InvalidMediaKeyError);
    await expect(storage.delete(outside)).rejects.toThrow(InvalidMediaKeyError);
    expect(() => storage.publicUrl(outside.key)).toThrow(InvalidMediaKeyError);
  });
});

describe("URLs", () => {
  it("point to the API route", () => {
    expect(storage.publicUrl("p/test-1/a.avif")).toBe(
      "http://localhost:4000/v1/dev/media/public/p/test-1/a.avif",
    );
  });

  it("for uploads are bound to every declared detail and expire", async () => {
    vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") });
    const { url, method, headers, expiresAt } = await storage.presignPut(REF, {
      ...PNG,
      size: 10,
      expiresInSeconds: 900,
    });
    expect(method).toBe("PUT");
    expect(headers).toEqual({ "Content-Type": "image/png" });
    expect(expiresAt).toEqual(new Date("2026-01-01T00:15:00Z"));

    const { pathname, searchParams } = new URL(url);
    expect(pathname).toBe("/v1/dev/media/uploads/media-private/incoming/test-1");
    const signature = searchParams.get("signature") ?? "";
    const upload: SignedUpload = { ...REF, ...PNG, size: 10, expires: expiresAt.getTime() };
    expect(storage.isUploadAllowed(upload, signature)).toBe(true);
    for (const change of [
      { bucket: "media" as const },
      { key: "incoming/test-2" },
      { contentType: "image/webp" },
      { size: 11 },
      { expires: upload.expires + 1 },
    ]) {
      expect(storage.isUploadAllowed({ ...upload, ...change }, signature)).toBe(false);
    }
    expect(storage.isUploadAllowed(upload, "")).toBe(false);

    vi.setSystemTime(expiresAt);
    expect(storage.isUploadAllowed(upload, signature)).toBe(false);
  });
});
