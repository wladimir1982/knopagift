import { describe, expect, it } from "vitest";
import { assertSeedAllowed, parseSeedArguments } from "./seeding";

const LOCAL = "postgres://user:secret@127.0.0.1:5432/knopagift";
const REMOTE = "postgres://user:secret@db.example.com:5432/knopagift";

describe("seed safety checks", () => {
  it("never runs with NODE_ENV=production, with or without --reset", () => {
    const env = { NODE_ENV: "production" };
    expect(() => assertSeedAllowed({ reset: false }, LOCAL, env)).toThrow(/production/);
    expect(() => assertSeedAllowed({ reset: true }, LOCAL, env)).toThrow(/production/);
  });

  it("resets only localhost or 127.0.0.1", () => {
    const env = { NODE_ENV: "development" };
    expect(() => assertSeedAllowed({ reset: true }, LOCAL, env)).not.toThrow();
    expect(() =>
      assertSeedAllowed({ reset: true }, "postgres://user:secret@localhost/knopagift", env),
    ).not.toThrow();
    expect(() => assertSeedAllowed({ reset: true }, REMOTE, env)).toThrow(/local database/);
  });

  it("seeds an empty remote database without a reset", () => {
    expect(() => assertSeedAllowed({ reset: false }, REMOTE, {})).not.toThrow();
  });

  it("never repeats the URL in its errors", () => {
    let message = "";
    try {
      assertSeedAllowed({ reset: true }, REMOTE, {});
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).not.toBe("");
    expect(message).not.toContain("secret");
    expect(message).not.toContain("db.example.com");
  });

  it("reads --reset and rejects anything else", () => {
    expect(parseSeedArguments([])).toEqual({ reset: false });
    expect(parseSeedArguments(["--reset"])).toEqual({ reset: true });
    expect(parseSeedArguments(["--", "--reset"])).toEqual({ reset: true });
    expect(() => parseSeedArguments(["--force"])).toThrow(/Unknown argument: --force/);
  });
});
