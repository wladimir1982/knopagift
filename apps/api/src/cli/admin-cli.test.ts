import { describe, expect, it } from "vitest";
import { UsageError, parseAdminCommand } from "./admin-cli";

describe("parseAdminCommand", () => {
  it("parses create and enrol", () => {
    expect(parseAdminCommand(["create", "--email", "a@example.com", "--name", "Anna K"])).toEqual({
      command: "create",
      email: "a@example.com",
      displayName: "Anna K",
    });
    expect(parseAdminCommand(["enrol", "--email=a@example.com"])).toEqual({
      command: "enrol",
      email: "a@example.com",
    });
  });

  it("rejects missing, unknown and misplaced options", () => {
    for (const argv of [
      [],
      ["create"],
      ["create", "--email", "a@example.com"],
      ["enrol"],
      ["enrol", "--email", "a@example.com", "--name", "Anna"],
      ["delete", "--email", "a@example.com"],
      ["create", "--email", "a@example.com", "--name", "A", "--admin"],
      ["enrol", "--email", "a@example.com", "extra"],
    ]) {
      expect(() => parseAdminCommand(argv), argv.join(" ")).toThrow(UsageError);
    }
  });
});
