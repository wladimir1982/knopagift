import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import type { FormEvent } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "./button.js";

afterEach(cleanup);

describe("Button", () => {
  it("renders a non-submitting button with the primary variant by default", () => {
    render(<Button>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });
    expect(button.getAttribute("type")).toBe("button");
    expect(button.dataset.variant).toBe("primary");
  });

  it("does nothing while its action runs, and keeps the focus", async () => {
    const onPress = vi.fn();
    const { rerender } = render(<Button onPress={onPress}>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });
    await userEvent.click(button);
    expect(onPress).toHaveBeenCalledTimes(1);

    rerender(
      <Button onPress={onPress} isPending>
        Save
      </Button>,
    );
    await userEvent.click(button);
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(button);
  });

  it("says that its action is running", () => {
    const save = (isPending: boolean) => (
      <Button isPending={isPending} pendingText="Виконуємо…">
        Зберегти
      </Button>
    );
    const { rerender } = render(save(false));
    expect(screen.queryByRole("progressbar")).toBeNull();
    rerender(save(true));
    // React Aria announces the content of the button, so the progress must be inside it.
    const progress = screen.getByRole("progressbar", { name: "Виконуємо…" });
    expect(screen.getByRole("button").contains(progress)).toBe(true);
  });

  it("does not let Enter submit the form again while it is pending", async () => {
    const onSubmit = vi.fn((event: FormEvent) => event.preventDefault());
    const form = (isPending: boolean) => (
      <form onSubmit={onSubmit}>
        <input aria-label="Name" />
        <Button type="submit" isPending={isPending}>
          Save
        </Button>
      </form>
    );
    const { rerender } = render(form(false));
    await userEvent.type(screen.getByLabelText("Name"), "a{Enter}");
    expect(onSubmit).toHaveBeenCalledTimes(1);

    rerender(form(true));
    await userEvent.type(screen.getByLabelText("Name"), "b{Enter}{Enter}{Enter}");
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
