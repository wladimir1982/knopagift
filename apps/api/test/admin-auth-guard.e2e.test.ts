// The admin guard and the Origin check, without a database: every request here is refused before
// the guard would query it. The flows themselves are in admin-auth.integration.test.ts.
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, server } from "./support/test-app";

const ADMIN_ORIGIN = "http://localhost:5173";
const UNREACHABLE_DATABASE_URL = "postgres://test:test@127.0.0.1:1/test";
const SOME_UUID = "0193f7a0-0000-7000-8000-000000000001";

/**
 * The only admin routes that work without a session: how a session is obtained. Adding a route
 * here is a security decision; every other /v1/admin route must answer 401 without one.
 */
const PUBLIC_ADMIN_ROUTES = [
  "POST /v1/admin/auth/device-code",
  "POST /v1/admin/auth/device-code/enrol",
  "POST /v1/admin/auth/device-code/options",
  "POST /v1/admin/auth/device-code/verify",
  "POST /v1/admin/auth/enrolment/options",
  "POST /v1/admin/auth/enrolment/verify",
  "POST /v1/admin/auth/sign-in/options",
  "POST /v1/admin/auth/sign-in/verify",
].sort();

interface RegisteredRoute {
  method: string;
  path: string;
}

/** Every route Express knows, read from its router (Express 5: `app.router.stack`). */
function registeredRoutes(app: NestExpressApplication): RegisteredRoute[] {
  const express = app.getHttpAdapter().getInstance() as {
    router: { stack: { route?: { path: unknown; methods: Record<string, boolean> } }[] };
  };
  return express.router.stack.flatMap((layer) => {
    const route = layer.route;
    if (!route || typeof route.path !== "string") return [];
    const path = route.path;
    return Object.keys(route.methods)
      .filter((method) => method !== "_all")
      .map((method) => ({ method: method.toUpperCase(), path }));
  });
}

function call(app: NestExpressApplication, method: string, path: string) {
  const url = path.replace(/:[A-Za-z]+/g, SOME_UUID);
  const agent = request(server(app));
  switch (method) {
    case "GET":
      return agent.get(url);
    case "POST":
      return agent.post(url);
    case "PUT":
      return agent.put(url);
    case "PATCH":
      return agent.patch(url);
    case "DELETE":
      return agent.delete(url);
    default:
      throw new Error(`Add ${method} to call()`);
  }
}

describe("admin guard", () => {
  let app: NestExpressApplication;
  let adminRoutes: RegisteredRoute[];

  beforeAll(async () => {
    app = await createTestApp({
      NODE_ENV: "test",
      DATABASE_URL: UNREACHABLE_DATABASE_URL,
      ADMIN_ORIGIN,
    });
    adminRoutes = registeredRoutes(app).filter((route) => route.path.startsWith("/v1/admin"));
  });

  afterAll(async () => {
    await app.close();
  });

  it("finds the admin routes", () => {
    // Guards against the enumeration silently finding nothing (an Express upgrade, say).
    expect(adminRoutes.length).toBeGreaterThanOrEqual(14);
    expect(adminRoutes).toContainEqual({ method: "GET", path: "/v1/admin/auth/me" });
  });

  it("protects every admin route except the explicit allowlist", async () => {
    const unprotected: string[] = [];
    for (const { method, path } of adminRoutes) {
      const response = await call(app, method, path).set("Origin", ADMIN_ORIGIN);
      const isRefused =
        response.status === 401 && (response.body as { code?: string }).code === "unauthenticated";
      if (!isRefused) unprotected.push(`${method} ${path}`);
    }
    expect(unprotected.sort()).toEqual(PUBLIC_ADMIN_ROUTES);
  });

  it("decides by the matched route, so case and trailing slashes change nothing", async () => {
    await request(server(app)).get("/V1/ADMIN/AUTH/ME").expect(401);
    await request(server(app)).get("/v1/admin/auth/me/").expect(401);
    await request(server(app)).get("/v1/Admin/auth/passkeys").expect(401);
  });

  it("refuses a malformed session cookie without asking the database", async () => {
    // A well-formed but forged token is refused in admin-auth.integration.test.ts.
    await request(server(app)).get("/v1/admin/auth/me").set("Cookie", "kg_admin=x").expect(401);
    const response = await request(server(app))
      .get("/v1/admin/auth/me")
      .set("Cookie", "__Host-kg_admin=garbage")
      .expect(401);
    // A bad cookie is cleared, with the same flags it was set with.
    const [cleared] = response.headers["set-cookie"] as unknown as string[];
    expect(cleared).toMatch(/^__Host-kg_admin=; /);
    expect(cleared).toContain("Secure");
    expect(cleared).toContain("HttpOnly");
    expect(cleared).toContain("SameSite=Strict");
  });

  it("answers errors as problem details and never lets them be cached", async () => {
    const response = await request(server(app)).get("/v1/admin/auth/me").expect(401);
    expect(response.headers["content-type"]).toMatch(/^application\/problem\+json/);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({
      type: "about:blank",
      title: "Unauthorized",
      status: 401,
      code: "unauthenticated",
    });
  });
});

describe("Origin check", () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp({
      NODE_ENV: "test",
      DATABASE_URL: UNREACHABLE_DATABASE_URL,
      ADMIN_ORIGIN,
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it("refuses a state-changing admin request without an allowed Origin, sign-in included", async () => {
    for (const origin of [
      undefined,
      "https://evil.example",
      "null",
      `${ADMIN_ORIGIN}.evil.example`,
    ]) {
      const attempt = request(server(app)).post("/v1/admin/auth/sign-in/options");
      const response = await (origin === undefined ? attempt : attempt.set("Origin", origin));
      expect(response.status, String(origin)).toBe(403);
      expect((response.body as { code: string }).code).toBe("origin_not_allowed");
    }
  });

  it("checks the Origin before the session", async () => {
    const response = await request(server(app))
      .post("/v1/admin/auth/sign-out")
      .set("Origin", "https://evil.example")
      .expect(403);
    expect((response.body as { code: string }).code).toBe("origin_not_allowed");
  });

  it("does not apply to reads", async () => {
    // No Origin, and still the session decides: 401, not 403.
    await request(server(app)).get("/v1/admin/auth/me").expect(401);
  });

  it("does not apply outside /v1/admin", async () => {
    await request(server(app))
      .get("/v1/public/health")
      .set("Origin", "https://evil.example")
      .expect(200);
  });
});

describe("request bodies", () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp({
      NODE_ENV: "test",
      DATABASE_URL: UNREACHABLE_DATABASE_URL,
      ADMIN_ORIGIN,
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it("answers malformed JSON with problem details", async () => {
    const response = await request(server(app))
      .post("/v1/admin/auth/sign-in/verify")
      .set("Origin", ADMIN_ORIGIN)
      .set("Content-Type", "application/json")
      .send("{not json")
      .expect(400);
    expect(response.headers["content-type"]).toMatch(/^application\/problem\+json/);
    expect((response.body as { code: string }).code).toBe("bad_request");
  });

  it("does not parse form bodies (JSON only)", async () => {
    const response = await request(server(app))
      .post("/v1/admin/auth/sign-in/verify")
      .set("Origin", ADMIN_ORIGIN)
      .type("form")
      .send("credential=x")
      .expect(400);
    expect((response.body as { code: string }).code).toBe("validation_failed");
  });

  it("answers an oversized body with problem details", async () => {
    const response = await request(server(app))
      .post("/v1/admin/auth/sign-in/verify")
      .set("Origin", ADMIN_ORIGIN)
      .send({ padding: "x".repeat(200_000) })
      .expect(413);
    expect((response.body as { code: string }).code).toBe("payload_too_large");
  });
});
