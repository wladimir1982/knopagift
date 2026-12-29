import { describe, expect, it } from "vitest";
import { PermanentJobError, readJobFailure, recordJobFailure, toJobFailure } from "./job-handler";

describe("job failures", () => {
  it("reads back what an attempt recorded, without NUL characters", () => {
    const failure = toJobFailure(new PermanentJobError("unsupported_file", "bad\0 header"));
    expect(readJobFailure(recordJobFailure(failure))).toEqual({
      code: "unsupported_file",
      message: "bad header",
    });
  });

  it("never takes a database or network error for a handler's code", () => {
    const output = { code: "ECONNREFUSED", message: "connect ECONNREFUSED" };
    expect(readJobFailure(output).code).toBe("interrupted");
    expect(readJobFailure(null).code).toBe("interrupted");
  });
});
