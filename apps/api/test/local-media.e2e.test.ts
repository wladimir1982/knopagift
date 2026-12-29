// The local media adapter through the API (#71): what a browser does with the URLs it is given.
// No database is needed.
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  MEDIA_STORAGE,
  type MediaObjectRef,
  type MediaStorage,
} from "../src/media-storage/media-storage";
import { createTestApp, server } from "./support/test-app";

const ADMIN_ORIGIN = "http://localhost:5173";
const DATABASE_URL = "postgres://test:test@127.0.0.1:1/test";
const DATA = Buffer.from("not really an image");
const PNG = "image/png";

let directory: string;
let app: NestExpressApplication;
let storage: MediaStorage;
let uploads = 0;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "knopagift-media-"));
  // The path contains a dot folder, like the default apps/api/.media.
  app = await createTestApp({
    NODE_ENV: "test",
    DATABASE_URL,
    ADMIN_ORIGIN,
    MEDIA_LOCAL_DIR: join(directory, ".media"),
  });
  storage = app.get<MediaStorage>(MEDIA_STORAGE);
});

afterAll(async () => {
  await app.close();
  await rm(directory, { recursive: true, force: true });
});

/** The part after the origin: supertest runs the API on a port of its own. */
function pathOf(url: string): string {
  const { origin, pathname, search } = new URL(url);
  expect(origin).toBe("http://localhost:4000");
  return pathname + search;
}

async function newUpload(size = DATA.length, contentType = PNG) {
  uploads += 1;
  const ref: MediaObjectRef = { bucket: "media-private", key: `incoming/test-${uploads}` };
  const { url, headers } = await storage.presignPut(ref, {
    contentType,
    size,
    expiresInSeconds: 900,
  });
  return { ref, headers, path: pathOf(url) };
}

describe("uploading to a presigned URL", () => {
  it("stores the file, without a session", async () => {
    const { ref, headers, path } = await newUpload();
    const response = await request(server(app))
      .put(path)
      .set("Origin", ADMIN_ORIGIN)
      .set(headers)
      .send(DATA);
    expect(response.status, response.text).toBe(200);
    expect(response.headers["access-control-allow-origin"]).toBe(ADMIN_ORIGIN);
    expect(await storage.head(ref)).toEqual({ size: DATA.length, contentType: PNG });
  });

  it("accepts files larger than the JSON body limit", async () => {
    const large = Buffer.alloc(2 * 1024 * 1024, 1);
    const { ref, headers, path } = await newUpload(large.length);
    await request(server(app)).put(path).set(headers).send(large).expect(200);
    expect((await storage.head(ref))?.size).toBe(large.length);
  });

  it("passes the CORS preflight for the admin origin only", async () => {
    const { path } = await newUpload();
    const preflight = (origin: string) =>
      request(server(app))
        .options(path)
        .set("Origin", origin)
        .set("Access-Control-Request-Method", "PUT")
        .set("Access-Control-Request-Headers", "content-type");
    const allowed = await preflight(ADMIN_ORIGIN).expect(204);
    expect(allowed.headers["access-control-allow-origin"]).toBe(ADMIN_ORIGIN);
    expect(allowed.headers["access-control-allow-methods"]).toContain("PUT");
    expect(allowed.headers["access-control-allow-headers"]).toBe("content-type");
    const other = await preflight("https://evil.example");
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("refuses another type or size than declared", async () => {
    const type = await newUpload();
    await request(server(app))
      .put(type.path)
      .set("Content-Type", "image/webp")
      .send(DATA)
      .expect(403);
    const size = await newUpload(DATA.length - 1);
    await request(server(app)).put(size.path).set(size.headers).send(DATA).expect(403);
    expect(await storage.head(type.ref)).toBeUndefined();
    expect(await storage.head(size.ref)).toBeUndefined();
  });

  it("refuses a changed, unsigned or expired URL", async () => {
    const { ref, headers, path } = await newUpload();
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() - 901_000);
    const expired = await newUpload();
    clock.mockRestore();
    for (const wrong of [
      path.replace(ref.key, "incoming/other"),
      path.replace("/media-private/", "/media/"),
      path.replace("size=19", "size=20"),
      path.replace(/&signature=.*/, ""),
      expired.path,
    ]) {
      const response = await request(server(app)).put(wrong).set(headers).send(DATA);
      expect(response.status, wrong).toBe(403);
      expect(response.body).toMatchObject({ code: "forbidden" });
    }
    await request(server(app))
      .put(path.replace("/media-private/", "/other/"))
      .set(headers)
      .send(DATA)
      .expect(404);
    expect(await storage.head(ref)).toBeUndefined();
  });
});

describe("a cancelled upload", () => {
  it("stores nothing", async () => {
    const { ref, headers, path } = await newUpload(1_000_000);
    const files = () => readdir(join(directory, ".media", "media-private", "files"));
    const before = await files();
    await app.listen(0, "127.0.0.1");
    const { port } = (server(app) as unknown as { address(): AddressInfo }).address();
    const upload = httpRequest({
      host: "127.0.0.1",
      port,
      path,
      method: "PUT",
      headers: { ...headers, "Content-Length": 1_000_000 },
    });
    upload.on("error", () => undefined);
    upload.write(Buffer.alloc(1000));
    // The API has started writing the file, then removes it.
    await vi.waitFor(async () => expect((await files()).length).toBe(before.length + 1));
    upload.destroy();
    await vi.waitFor(async () => expect(await files()).toEqual(before));
    expect(await storage.head(ref)).toBeUndefined();
  });
});

describe("public files", () => {
  const ref: MediaObjectRef = { bucket: "media", key: "p/test/a.png" };
  let path: string;

  beforeAll(async () => {
    await storage.put(ref, DATA, { contentType: PNG, cacheControl: "public, max-age=60" });
    path = pathOf(storage.publicUrl(ref.key));
  });

  it("are served with their type and cache control", async () => {
    const response = await request(server(app)).get(path).expect(200);
    expect(response.body).toEqual(DATA);
    expect(response.headers).toMatchObject({
      "content-type": PNG,
      "cache-control": "public, max-age=60",
      "x-content-type-options": "nosniff",
    });
  });

  it("are served in ranges, for video", async () => {
    const response = await request(server(app)).get(path).set("Range", "bytes=0-2").expect(206);
    expect(response.headers["content-range"]).toBe(`bytes 0-2/${DATA.length}`);
    expect(response.body).toEqual(DATA.subarray(0, 3));
    await request(server(app)).get(path).set("Range", "bytes=999-").expect(416);
  });

  it("do not include private files, metadata or anything outside the folder", async () => {
    const secret: MediaObjectRef = { bucket: "media-private", key: "originals/test.png" };
    await storage.put(secret, DATA, { contentType: PNG });
    for (const key of [
      secret.key,
      "missing.png",
      "p/test",
      "..%2f..%2fmedia-private%2fkeys%2foriginals%2ftest.png",
      "%2e%2e/%2e%2e/media-private/keys/originals/test.png",
      "..%5c..%5cmedia-private%5ckeys%5coriginals%5ctest.png",
      "..%2fkeys%2fp%2ftest%2fa.png.json",
    ]) {
      const response = await request(server(app)).get(`/v1/dev/media/public/${key}`);
      expect(response.status, key).toBe(404);
    }
  });
});

describe("the /v1/dev/media routes", () => {
  it("are not in the OpenAPI document", async () => {
    const response = await request(server(app)).get("/docs-json").expect(200);
    const { paths } = response.body as { paths: Record<string, unknown> };
    expect(Object.keys(paths).filter((path) => path.includes("/dev/"))).toEqual([]);
  });

  it("do not exist when media is stored in S3", async () => {
    const s3App = await createTestApp({
      NODE_ENV: "test",
      DATABASE_URL,
      MEDIA_STORAGE: "s3",
      MEDIA_S3_ENDPOINT: "https://account.r2.invalid",
      MEDIA_S3_ACCESS_KEY_ID: "test-access-key",
      MEDIA_S3_SECRET_ACCESS_KEY: "test-secret-key",
      MEDIA_PUBLIC_URL: "https://media.invalid",
    });
    try {
      const { headers, path } = await newUpload();
      await request(server(s3App)).put(path).set(headers).send(DATA).expect(404);
      await request(server(s3App)).get("/v1/dev/media/public/p/test/a.png").expect(404);
    } finally {
      await s3App.close();
    }
  });
});
