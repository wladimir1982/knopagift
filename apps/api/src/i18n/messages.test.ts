import { describe, expect, it } from "vitest";
import { fill, fillLines, messages } from "./messages";

describe("fill", () => {
  it("replaces every placeholder", () => {
    expect(fill("{a} and {b}, {a}", { a: 1, b: "two" })).toBe("1 and two, 1");
  });

  it("throws on a placeholder without a value", () => {
    expect(() => fill("Code: {code}", {})).toThrow(/\{code\}/);
  });

  it("joins filled lines", () => {
    expect(fillLines(["A {x}", "", "B"], { x: "y" })).toBe("A y\n\nB");
  });
});

describe("admin e-mail texts", () => {
  it("fill with the values the mailer passes", () => {
    const { deviceCode, deviceCodeUsed, passkeyAdded } = messages.mail;
    expect(fillLines(deviceCode.lines, { code: "012345", minutes: 10 })).toContain("012345");
    expect(() => fillLines(deviceCodeUsed.lines, { time: "t", browser: "b" })).not.toThrow();
    expect(() =>
      fillLines(passkeyAdded.lines, { time: "t", label: "l", browser: "b" }),
    ).not.toThrow();
  });
});
