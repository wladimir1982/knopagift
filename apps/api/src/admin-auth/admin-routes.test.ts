import { describe, expect, it } from "vitest";
import { isAdminRoutePath, isOriginAllowed, isStateChanging } from "./admin-routes";

const ADMIN_ORIGIN = "https://admin.knopagift.com";

describe("admin routes", () => {
  it("recognises the admin surface by the matched route pattern", () => {
    expect(isAdminRoutePath("/v1/admin")).toBe(true);
    expect(isAdminRoutePath("/v1/admin/auth/me")).toBe(true);
    expect(isAdminRoutePath("/v1/admin/auth/passkeys/:id")).toBe(true);
    expect(isAdminRoutePath("/V1/Admin/products")).toBe(true);
  });

  it("leaves the other surfaces alone", () => {
    expect(isAdminRoutePath("/v1/public/health")).toBe(false);
    expect(isAdminRoutePath("/v1/account/orders")).toBe(false);
    expect(isAdminRoutePath("/v1/webhooks/payments")).toBe(false);
    expect(isAdminRoutePath("/v1/administrators")).toBe(false);
    expect(isAdminRoutePath("/v1/public/admin")).toBe(false);
  });
});

describe("Origin check", () => {
  it("applies to every method but GET, HEAD and OPTIONS", () => {
    for (const method of ["GET", "HEAD", "OPTIONS", "get"]) {
      expect(isStateChanging(method), method).toBe(false);
    }
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "post", "PROPFIND"]) {
      expect(isStateChanging(method), method).toBe(true);
    }
  });

  it("accepts only an exact origin from the allowlist", () => {
    expect(isOriginAllowed(ADMIN_ORIGIN, [ADMIN_ORIGIN])).toBe(true);
    expect(isOriginAllowed(undefined, [ADMIN_ORIGIN])).toBe(false);
    expect(isOriginAllowed("null", [ADMIN_ORIGIN, "null"])).toBe(false);
    expect(isOriginAllowed("https://evil.example", [ADMIN_ORIGIN])).toBe(false);
    expect(isOriginAllowed(`${ADMIN_ORIGIN}.evil.example`, [ADMIN_ORIGIN])).toBe(false);
    expect(isOriginAllowed("http://admin.knopagift.com", [ADMIN_ORIGIN])).toBe(false);
    expect(isOriginAllowed(`${ADMIN_ORIGIN}/`, [ADMIN_ORIGIN])).toBe(false);
  });
});
