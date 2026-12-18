import { Logger } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LogMailSender } from "./log-mail-sender";

const message = { to: "admin@example.test", subject: "Code", text: "Ваш код: 123456" };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("LogMailSender", () => {
  it("writes the message to the log outside production", async () => {
    const log = vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);
    await new LogMailSender({ isProduction: false }).send(message);
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0]?.[0]).toContain("123456");
  });

  it("never logs the content in production and reports the message as not sent", async () => {
    const log = vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);
    await expect(new LogMailSender({ isProduction: true }).send(message)).rejects.toThrow(
      /No e-mail provider/,
    );
    expect(log).not.toHaveBeenCalled();
  });
});
