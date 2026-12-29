import { describe, expect, it } from "vitest";
import { InvalidMediaKeyError, assertMediaKey, assertPresignPutOptions } from "./validation";

describe("assertMediaKey", () => {
  it.each([
    "incoming/0193f7a0-0000-7000-8000-000000000001",
    "p/0193f7a0-0000-7000-8000-000000000001/ab12cd-960.avif",
    "a",
    "console/common.jpg",
  ])("accepts %s", (key) => {
    expect(() => assertMediaKey(key)).not.toThrow();
  });

  it.each([
    "",
    "/a",
    "a/",
    "a//b",
    ".",
    "..",
    "../a",
    "a/../b",
    "a/.hidden",
    "a\\b",
    "c:/a",
    "a:stream",
    "a.",
    "a ",
    "A.jpg",
    "a%2fb",
    "a?b",
    "a\0",
    "a\n",
    "con",
    "a/nul.jpg",
    "com1.png",
    "a".repeat(201),
  ])("refuses %j", (key) => {
    expect(() => assertMediaKey(key)).toThrow(InvalidMediaKeyError);
  });
});

describe("assertPresignPutOptions", () => {
  const valid = { contentType: "image/png", size: 1, expiresInSeconds: 900 };

  it("accepts a declared type, size and expiry", () => {
    expect(() => assertPresignPutOptions(valid)).not.toThrow();
  });

  it.each([
    { contentType: "" },
    { contentType: "png" },
    { contentType: "image/png\r\nX-Evil: 1" },
    { size: 0 },
    { size: -1 },
    { size: 1.5 },
    { size: Number.NaN },
    { expiresInSeconds: 0 },
    { expiresInSeconds: 7 * 24 * 60 * 60 + 1 },
  ])("refuses %j", (wrong) => {
    expect(() => assertPresignPutOptions({ ...valid, ...wrong })).toThrow(RangeError);
  });
});
