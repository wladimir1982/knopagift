import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import type { App } from "supertest/types";
import { afterEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module";
import { loadConfig } from "../src/config";
import { configureApp } from "../src/configure-app";

const ADMIN_ORIGIN = "http://localhost:5173";

/** Nest types the HTTP server as any; supertest needs its App type. */
function server(app: INestApplication): App {
  return app.getHttpServer() as App;
}

async function createApp(env: NodeJS.ProcessEnv): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app, loadConfig(env));
  await app.init();
  return app;
}

describe("API smoke test", () => {
  let app: INestApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it("answers the public health check", async () => {
    app = await createApp({ NODE_ENV: "test" });
    await request(server(app)).get("/v1/public/health").expect(200, { status: "ok" });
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
