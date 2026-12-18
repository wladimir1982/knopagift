import { Logger } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BackgroundTasks } from "./background-tasks";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("BackgroundTasks", () => {
  it("runs a task without the caller waiting, and idle() waits for it", async () => {
    const tasks = new BackgroundTasks();
    const done = vi.fn();
    tasks.run("test", async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      done();
    });
    expect(done).not.toHaveBeenCalled();
    await tasks.idle();
    expect(done).toHaveBeenCalledOnce();
  });

  it("logs a failing task instead of leaving an unhandled rejection", async () => {
    const error = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const tasks = new BackgroundTasks();
      tasks.run("send mail", () => Promise.reject(new Error("provider down")));
      tasks.run("throws synchronously", () => {
        throw new Error("boom");
      });
      await tasks.idle();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(error).toHaveBeenCalledTimes(2);
      expect(error.mock.calls.map(([message]) => message as string).sort()).toEqual([
        "send mail failed",
        "throws synchronously failed",
      ]);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("idle() also waits for tasks started by tasks", async () => {
    const tasks = new BackgroundTasks();
    const done = vi.fn();
    tasks.run("outer", () => {
      tasks.run("inner", async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        done();
      });
      return Promise.resolve();
    });
    await tasks.idle();
    expect(done).toHaveBeenCalledOnce();
  });
});
