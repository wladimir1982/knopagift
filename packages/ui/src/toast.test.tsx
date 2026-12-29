import { act, cleanup, render, screen } from "@testing-library/react";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toasts, showToast, type ToastMessage } from "./toast.js";

const closes: (() => void)[] = [];
const show = (message: ToastMessage) => act(() => void closes.push(showToast(message)));

beforeEach(() => {
  vi.useFakeTimers();
  render(<Toasts />);
});
afterEach(() => {
  act(() => closes.splice(0).forEach((close) => close()));
  cleanup();
  vi.useRealTimers();
});

const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe("showToast", () => {
  it("announces a message and removes it after a while", () => {
    const onClose = vi.fn();
    show({ text: "Saved", onClose });
    expect(screen.getByRole("alert").textContent).toBe("Saved");
    wait(7_000);
    expect(screen.queryByText("Saved")).not.toBeNull();
    wait(2_000);
    expect(screen.queryByText("Saved")).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps errors and messages with an action until a person closes them", () => {
    show({ text: "Not sent", tone: "danger" });
    show({ text: "Removed", action: { label: "Undo", onPress: () => {} } });
    wait(60_000);
    expect(screen.queryByText("Not sent")).not.toBeNull();
    expect(screen.queryByText("Removed")).not.toBeNull();
  });

  it("runs the action once and closes the message", () => {
    const onPress = vi.fn();
    show({ text: "Removed", action: { label: "Undo", onPress } });
    act(() => screen.getByRole("button", { name: "Undo" }).click());
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Removed")).toBeNull();
  });

  it("returns a function that closes the message", () => {
    show({ text: "Uploading", tone: "danger" });
    act(() => closes[0]?.());
    expect(screen.queryByText("Uploading")).toBeNull();
  });
});

it("is the only file that uses the unstable API", async () => {
  const files = (await readdir(import.meta.dirname)).filter((name) => /^[^.]+\.tsx?$/.test(name));
  const users = [];
  for (const file of files) {
    const source = await readFile(join(import.meta.dirname, file), "utf8");
    if (source.includes("UNSTABLE_")) users.push(file);
  }
  expect(users).toEqual(["toast.tsx"]);
});
