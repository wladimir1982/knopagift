import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import type { App } from "supertest/types";
import { afterEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module";
import { loadConfig } from "../src/config";
import { configureApp } from "../src/configure-app";

const ADMIN_ORIGIN = "http://localhost:5173";
// Nothing listens on port 1: connections are refused at once. These tests run without a database
// (pnpm test); the ones that need one are *.integration.test.ts (pnpm test:integration).
const UNREACHABLE_DATABASE_URL = "postgres://test:test@127.0.0.1:1/test";

/** Nest types the HTTP server as any; supertest needs its App type. */
function server(app: INestApplication): App {
  return app.getHttpServer() as App;
}

async function createApp(env: NodeJS.ProcessEnv): Promise<INestApplication> {
  const config = loadConfig({ DATABASE_URL: UNREACHABLE_DATABASE_URL, ...env });
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot({ databaseUrl: config.databaseUrl })],
  }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app, config);
  await app.init();
  return app;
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
    app = await createApp({ NODE_ENV: "production", ADMIN_ORIGIN });
    await request(server(app)).get("/docs-json").expect(404);
  });
});
