import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { createTestApp, server } from "./support/test-app";

const ADMIN_ORIGIN = "http://localhost:5173";
// Nothing listens on port 1: connections are refused at once. These tests run without a database
// (pnpm test); the ones that need one are *.integration.test.ts (pnpm test:integration).
const UNREACHABLE_DATABASE_URL = "postgres://test:test@127.0.0.1:1/test";

function createApp(env: NodeJS.ProcessEnv): Promise<INestApplication> {
  return createTestApp({ DATABASE_URL: UNREACHABLE_DATABASE_URL, ...env });
}

describe("API smoke test", () => {
  let app: INestApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it("answers the public health check without the database", async () => {
    app = await createApp({ NODE_ENV: "test" });
    await request(server(app)).get("/v1/public/health").expect(200, { status: "ok" });
  });

  it("reports not ready, without details or caching, when the database is unreachable", async () => {
    app = await createApp({ NODE_ENV: "test" });
    const response = await request(server(app)).get("/v1/public/health/ready").expect(503);
    expect(response.body).toEqual({ status: "unavailable" });
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("allows CORS only for the admin origin", async () => {
    app = await createApp({ NODE_ENV: "test", ADMIN_ORIGIN });
    const allowed = await request(server(app)).get("/v1/public/health").set("Origin", ADMIN_ORIGIN);
    expect(allowed.headers["access-control-allow-origin"]).toBe(ADMIN_ORIGIN);

    const other = await request(server(app))
      .get("/v1/public/health")
      .set("Origin", "https://evil.example");
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("publishes the OpenAPI document outside production", async () => {
    app = await createApp({ NODE_ENV: "test" });
    const response = await request(server(app)).get("/docs-json").expect(200);
    const body = response.body as {
      paths: Record<string, { get?: { operationId?: string } }>;
    };
    // The generated client names its functions after operation ids.
    expect(body.paths["/v1/public/health"]?.get?.operationId).toBe("healthCheck");
  });

  it("hides the OpenAPI document in production", async () => {
    app = await createApp({
      NODE_ENV: "production",
      ADMIN_ORIGIN: "https://admin.knopagift.test",
      ADMIN_RP_ID: "knopagift.test",
      ADMIN_CODE_SECRET: "test-admin-code-secret-0123456789abcdef",
      MEDIA_STORAGE: "s3",
      MEDIA_S3_ENDPOINT: "https://account.r2.invalid",
      MEDIA_S3_ACCESS_KEY_ID: "test-access-key",
      MEDIA_S3_SECRET_ACCESS_KEY: "test-secret-key",
      MEDIA_PUBLIC_URL: "https://media.invalid",
    });
    await request(server(app)).get("/docs-json").expect(404);
  });
});
