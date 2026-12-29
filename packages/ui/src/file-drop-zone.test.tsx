import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sortFiles } from "./accepted-files.js";
import { FileDropZone } from "./file-drop-zone.js";

afterEach(cleanup);

const file = (name: string, type: string) => new File(["x"], name, { type });
const png = file("a.png", "image/png");
const jpeg = file("b.JPG", "image/jpeg");
const text = file("c.txt", "text/plain");
/** Windows does not know this type. */
const heic = file("d.HEIC", "");

describe("sortFiles", () => {
  it.each([
    { accept: [], accepted: [png, jpeg, text, heic] },
    { accept: ["*/*"], accepted: [png, jpeg, text, heic] },
    { accept: ["image/png"], accepted: [png] },
    { accept: ["image/*"], accepted: [png, jpeg] },
    { accept: ["image/*", ".heic"], accepted: [png, jpeg, heic] },
  ])("accepts by $accept", ({ accept, accepted }) => {
    const all = [png, jpeg, text, heic];
    const sorted = sortFiles(all, accept);
    expect(sorted.accepted).toEqual(accepted);
    expect(sorted.rejected).toEqual(all.filter((one) => !accepted.includes(one)));
  });
});

describe("FileDropZone", () => {
  // The file dialog's own filter is off: people can choose "all files" in it.
  const user = userEvent.setup({ applyAccept: false });
  const input = () => document.querySelector<HTMLInputElement>("input[type=file]")!;

  it("reads the hint with the button", () => {
    render(
      <FileDropZone label="Photos" hint="Up to 25 MB" buttonLabel="Choose" onFiles={vi.fn()} />,
    );
    const id = screen.getByRole("button", { name: "Choose" }).getAttribute("aria-describedby");
    expect(document.getElementById(id ?? "")?.textContent).toBe("Up to 25 MB");
  });

  it("sorts the files chosen in the dialog", async () => {
    const onFiles = vi.fn();
    render(
      <FileDropZone
        label="Photos"
        buttonLabel="Choose"
        accept={["image/*"]}
        allowsMultiple
        onFiles={onFiles}
      />,
    );
    expect(screen.getByRole("button", { name: "Choose" })).toBeTruthy();
    await user.upload(input(), [png, text]);
    expect(onFiles).toHaveBeenCalledExactlyOnceWith({ accepted: [png], rejected: [text] });
  });

  it("does not lose the other files silently when only one is allowed", async () => {
    const onFiles = vi.fn();
    render(<FileDropZone label="Photo" buttonLabel="Choose" onFiles={onFiles} />);
    // An input without `multiple` takes one file, but several can be dropped or pasted.
    const items = [png, jpeg].map((one) => ({
      kind: "file",
      type: one.type,
      getAsFile: () => one,
    }));
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.assign(paste, { clipboardData: { items, types: ["Files"], getData: () => "" } });
    screen.getAllByRole("button")[0]?.focus();
    document.activeElement?.dispatchEvent(paste);
    await vi.waitFor(() =>
      expect(onFiles).toHaveBeenCalledExactlyOnceWith({ accepted: [png], rejected: [jpeg] }),
    );
  });
});
