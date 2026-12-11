import { Controller, Get, Res } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { Response } from "express";
import request from "supertest";
import type { App } from "supertest/types";
import { describe, expect, it } from "vitest";
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_COOKIE_FLAGS,
  readSessionToken,
  sessionCookieOptions,
} from "./session-cookie";

const now = new Date("2026-12-11T12:00:00.000Z");

@Controller()
class CookieController {
  @Get()
  set(@Res() response: Response): void {
    const expiresAt = new Date(now.getTime() + 60_000);
    response.cookie(ADMIN_SESSION_COOKIE, "token", sessionCookieOptions(expiresAt, now)).end();
  }
}

describe("admin session cookie", () => {
  it("is a __Host- cookie that JavaScript cannot read and other sites never send", () => {
    expect(ADMIN_SESSION_COOKIE).toBe("__Host-kg_admin");
    expect(ADMIN_SESSION_COOKIE_FLAGS).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: "strict",
      path: "/",
    });
    expect(ADMIN_SESSION_COOKIE_FLAGS).not.toHaveProperty("domain");
  });

  it("is written by Express with every required attribute and no Domain", async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [CookieController] }).compile();
    const app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    const response = await request(app.getHttpServer() as App).get("/");
    await app.close();
    const [cookie] = response.headers["set-cookie"] as unknown as string[];
    expect(cookie).toMatch(/^__Host-kg_admin=token; /);
    expect(cookie).toContain("Max-Age=60");
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).not.toMatch(/Domain=/i);
  });

  it("never has a negative lifetime", () => {
    expect(sessionCookieOptions(new Date(now.getTime() - 1), now).maxAge).toBe(0);
  });

  it("reads the token from the Cookie header", () => {
    expect(readSessionToken(undefined)).toBeUndefined();
    expect(readSessionToken("")).toBeUndefined();
    expect(readSessionToken("__Host-kg_admin=abc.def")).toBe("abc.def");
    expect(readSessionToken("theme=dark; __Host-kg_admin=abc.def; other=1")).toBe("abc.def");
    expect(readSessionToken("__Host-kg_admin=first; __Host-kg_admin=second")).toBe("first");
  });

  it("ignores other cookies, including ones with a similar name", () => {
    expect(readSessionToken("kg_admin=abc")).toBeUndefined();
    expect(readSessionToken("__Host-kg_admin_x=abc")).toBeUndefined();
    expect(readSessionToken("__Host-kg_account=abc")).toBeUndefined();
    expect(readSessionToken("__Host-kg_admin=")).toBeUndefined();
    expect(readSessionToken("__Host-kg_admin")).toBeUndefined();
  });
});
