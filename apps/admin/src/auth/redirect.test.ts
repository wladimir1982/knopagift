import { describe, expect, it } from "vitest";
import { redirectSearch, safeRedirect } from "./redirect";
import { HOSTILE } from "./redirect.test-data";

describe("safeRedirect", () => {
  it.each(HOSTILE)("sends %j to the home page", (value) => {
    expect(safeRedirect(value)).toBe("/");
  });

  it.each([undefined, null, 7, true, {}, ["/settings/security"]])(
    "sends a value that is not a string (%j) to the home page",
    (value) => {
      expect(safeRedirect(value)).toBe("/");
    },
  );

  it.each(["/sign-in", "/sign-in/", "/sign-in?redirect=%2Fsign-in"])(
    "does not return to the sign-in page (%s)",
    (value) => {
      expect(safeRedirect(value)).toBe("/");
    },
  );

  it.each([
    "/",
    "/settings/security",
    "/products?category=%D0%BB%D1%8F%D0%BB%D1%8C%D0%BA%D0%B8&page=2",
    "/products?source=https://example.com//x",
    "/products/42#photos",
  ])("keeps a path inside the admin (%s)", (value) => {
    expect(safeRedirect(value)).toBe(value);
  });
});

describe("redirectSearch", () => {
  it("keeps a safe target and drops everything else", () => {
    expect(redirectSearch({ redirect: "/settings/security" })).toEqual({
      redirect: "/settings/security",
    });
    expect(redirectSearch({ redirect: "//evil.com" })).toStrictEqual({ redirect: undefined });
    expect(redirectSearch({ other: "x" })).toEqual({});
  });
});
