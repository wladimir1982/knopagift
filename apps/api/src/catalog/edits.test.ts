import { describe, expect, it } from "vitest";
import { ProblemException } from "../http/problem";
import { reorder, requireVersion } from "./edits";

describe("reorder", () => {
  const current = [
    { id: "a", position: 0 },
    { id: "b", position: 1 },
    { id: "c", position: 5 },
  ];

  it("returns only the rows that move", () => {
    expect(reorder(current, ["a", "c", "b"])).toEqual([
      { id: "c", position: 1 },
      { id: "b", position: 2 },
    ]);
    expect(reorder(current, ["a", "b", "c"])).toEqual([{ id: "c", position: 2 }]);
  });

  it.each([[["a", "b"]], [["a", "b", "b"]], [["a", "b", "d"]], [["a", "b", "c", "d"]]])(
    "refuses a list that is not exactly the current rows: %j",
    (ids) => {
      expect(() => reorder(current, ids)).toThrow(ProblemException);
    },
  );
});

describe("requireVersion", () => {
  it("returns the row only for its current version", () => {
    const row = { version: 2 };
    expect(requireVersion(row, 2)).toBe(row);
    expect(() => requireVersion(row, 1)).toThrow(
      expect.objectContaining({ code: "stale_version" }),
    );
    expect(() => requireVersion(undefined, 1)).toThrow(
      expect.objectContaining({ code: "not_found" }),
    );
  });
});
