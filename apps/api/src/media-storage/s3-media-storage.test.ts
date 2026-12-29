// The real SDK client with a fake HTTP handler: what is checked is the request that would be sent.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { describe, expect, it } from "vitest";
import { MediaSizeMismatchError } from "./exact-size";
import { MediaObjectNotFoundError, type MediaObjectRef } from "./media-storage";
import { S3MediaStorage } from "./s3-media-storage";
import { InvalidMediaKeyError } from "./validation";

const REF: MediaObjectRef = { bucket: "media-private", key: "incoming/test-1" };
const PNG = { contentType: "image/png" };
const DATA = Buffer.from("not really an image");

interface SentRequest {
  method: string;
  hostname: string;
  path: string;
  headers: Record<string, string>;
  body?: unknown;
}

interface Answer {
  status?: number;
  headers?: Record<string, string>;
  body?: string | Buffer;
}

function createStorage(answer: Answer = {}) {
  const requests: SentRequest[] = [];
  const storage = new S3MediaStorage(
    {
      endpoint: "https://account.r2.example",
      accessKeyId: "test-access-key",
      secretAccessKey: "test-secret-key",
      buckets: { media: "public-bucket", "media-private": "private-bucket" },
      publicUrl: "https://media.example",
    },
    {
      handle: (request: SentRequest) => {
        requests.push(request);
        return Promise.resolve({
          response: {
            statusCode: answer.status ?? 200,
            headers: answer.headers ?? {},
            body: Readable.from(answer.body === undefined ? [] : [Buffer.from(answer.body)]),
          },
        });
      },
    } as never,
  );
  return { storage, requests };
}

const NO_SUCH_KEY: Answer = {
  status: 404,
  headers: { "content-type": "application/xml" },
  body: "<Error><Code>NoSuchKey</Code><Message>Missing</Message></Error>",
};

describe("presignPut", () => {
  it("signs the exact type and size for a limited time, without calling storage", async () => {
    const { storage, requests } = createStorage();
    const { url, method, headers, expiresAt } = await storage.presignPut(REF, {
      ...PNG,
      size: 1234,
      expiresInSeconds: 900,
    });
    const { origin, pathname, searchParams } = new URL(url);
    expect(origin + pathname).toBe("https://account.r2.example/private-bucket/incoming/test-1");
    expect(searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host");
    expect(searchParams.get("X-Amz-Expires")).toBe("900");
    expect(searchParams.get("X-Amz-Credential")).toMatch(/\/auto\/s3\/aws4_request$/);
    expect(url).not.toContain("test-secret-key");
    expect({ method, headers }).toEqual({
      method: "PUT",
      headers: { "Content-Type": "image/png" },
    });
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now() + 890_000);
    expect(requests).toEqual([]);
  });

  it("contains no checksum of the empty body, which would break the upload on R2", async () => {
    const { storage } = createStorage();
    const { url } = await storage.presignPut(REF, { ...PNG, size: 1, expiresInSeconds: 60 });
    expect(url.toLowerCase()).not.toContain("checksum");
  });

  it("refuses an invalid size", async () => {
    const { storage } = createStorage();
    await expect(
      storage.presignPut(REF, { ...PNG, size: 0, expiresInSeconds: 60 }),
    ).rejects.toThrow(RangeError);
  });
});

describe("readStart", () => {
  it("asks for the first bytes only, and cuts an answer that ignores the range", async () => {
    const { storage, requests } = createStorage({
      headers: { "content-length": String(DATA.length) },
      body: DATA,
    });
    expect(await storage.readStart(REF, 3)).toEqual(DATA.subarray(0, 3));
    expect(requests[0]).toMatchObject({ method: "GET", headers: { range: "bytes=0-2" } });
  });

  it("rejects a missing object", async () => {
    const { storage } = createStorage(NO_SUCH_KEY);
    await expect(storage.readStart(REF, 3)).rejects.toThrow(MediaObjectNotFoundError);
  });
});

describe("objects", () => {
  it.each([
    ["bytes", () => DATA],
    ["a stream", () => ({ stream: Readable.from([DATA]), size: DATA.length })],
  ])("are written from %s with their length, type and cache control", async (_name, body) => {
    const { storage, requests } = createStorage();
    await storage.put(REF, body(), { ...PNG, cacheControl: "public, max-age=60" });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      method: "PUT",
      hostname: "account.r2.example",
      path: "/private-bucket/incoming/test-1",
      headers: {
        "content-length": String(DATA.length),
        "content-type": "image/png",
        "cache-control": "public, max-age=60",
      },
    });
    expect(Object.keys(requests[0]?.headers ?? {}).join()).not.toContain("checksum");
  });

  const headers = { "content-length": "19", "content-type": "image/png", "cache-control": "x" };
  const info = { size: 19, contentType: "image/png", cacheControl: "x" };

  it("are read as a stream", async () => {
    const { storage, requests } = createStorage({ headers, body: DATA });
    const { stream, ...rest } = await storage.get(REF);
    expect(await buffer(stream)).toEqual(DATA);
    expect(rest).toEqual(info);
    expect(requests[0]?.method).toBe("GET");
  });

  it("are described by head", async () => {
    const { storage, requests } = createStorage({ headers });
    expect(await storage.head(REF)).toEqual(info);
    expect(requests[0]?.method).toBe("HEAD");
  });

  it("without a reported size are an error, not an empty object", async () => {
    await expect(createStorage().storage.head(REF)).rejects.toThrow(/did not report the size/);
  });

  it("are deleted", async () => {
    const { storage, requests } = createStorage({ status: 204 });
    await storage.delete(REF);
    expect(requests[0]).toMatchObject({
      method: "DELETE",
      path: "/private-bucket/incoming/test-1",
    });
  });

  it("are copied between buckets", async () => {
    const { storage, requests } = createStorage({
      headers: { "content-type": "application/xml" },
      body: "<CopyObjectResult><ETag>x</ETag></CopyObjectResult>",
    });
    await storage.copy(REF, { bucket: "media", key: "p/a.png" });
    expect(requests[0]).toMatchObject({
      method: "PUT",
      path: "/public-bucket/p/a.png",
      headers: { "x-amz-copy-source": "private-bucket/incoming/test-1" },
    });
  });

  it("that are missing: head is undefined, get and copy reject", async () => {
    expect(await createStorage({ status: 404 }).storage.head(REF)).toBeUndefined();
    const { storage } = createStorage(NO_SUCH_KEY);
    await expect(storage.get(REF)).rejects.toThrow(MediaObjectNotFoundError);
    await expect(storage.copy(REF, { bucket: "media", key: "a" })).rejects.toThrow(
      MediaObjectNotFoundError,
    );
  });

  it("do not hide other errors as missing objects", async () => {
    const denied = {
      ...NO_SUCH_KEY,
      status: 403,
      body: "<Error><Code>AccessDenied</Code><Message>No</Message></Error>",
    };
    await expect(createStorage(denied).storage.get(REF)).rejects.toThrow(
      expect.objectContaining({ name: "AccessDenied" }),
    );
    await expect(createStorage({ status: 403 }).storage.head(REF)).rejects.toThrow();
  });

  it("refuse an invalid key without calling storage", async () => {
    const { storage, requests } = createStorage();
    const invalid: MediaObjectRef = { bucket: "media", key: "../private-bucket/x" };
    await expect(storage.head(invalid)).rejects.toThrow(InvalidMediaKeyError);
    await expect(storage.copy(REF, invalid)).rejects.toThrow(InvalidMediaKeyError);
    expect(requests).toEqual([]);
  });
});

describe("over a real connection", () => {
  /** A server that reads requests and never answers. */
  async function withSilentServer(
    run: (createStorage: (timeouts?: object) => S3MediaStorage) => Promise<void>,
  ): Promise<void> {
    const silent = createServer((request) => request.resume());
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const options = {
      endpoint: `http://127.0.0.1:${(silent.address() as AddressInfo).port}`,
      accessKeyId: "test-access-key",
      secretAccessKey: "test-secret-key",
      buckets: { media: "public-bucket", "media-private": "private-bucket" },
      publicUrl: "https://media.example",
    };
    try {
      await run((timeouts) => new S3MediaStorage(options, timeouts));
    } finally {
      silent.closeAllConnections();
      silent.close();
    }
  }

  it.each([DATA.length - 1, DATA.length + 1])(
    "a stream that is not the declared %i bytes is refused instead of hanging",
    async (size) => {
      await withSilentServer(async (create) => {
        await expect(
          create().put(REF, { stream: Readable.from([DATA]), size }, PNG),
        ).rejects.toThrow(MediaSizeMismatchError);
      });
    },
  );

  it("an error of the source stream reaches the caller", async () => {
    await withSilentServer(async (create) => {
      const stream = new Readable({
        read() {
          this.destroy(new Error("disk failed"));
        },
      });
      await expect(create().put(REF, { stream, size: 10 }, PNG)).rejects.toThrow("disk failed");
    });
  });

  it("a server that stops answering is given up on", async () => {
    await withSilentServer(async (create) => {
      await expect(create({ socketTimeout: 100 }).head(REF)).rejects.toThrow(/timed? ?out/i);
    });
  });
});

describe("publicUrl", () => {
  it("is on the public domain", () => {
    expect(createStorage().storage.publicUrl("p/a.avif")).toBe("https://media.example/p/a.avif");
  });
});
