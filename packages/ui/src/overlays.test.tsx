import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "./button.js";
import { Dialog, DialogTrigger } from "./dialog.js";
import { Menu, MenuItem, MenuTrigger } from "./menu.js";
import { Tab, TabList, TabPanel, Tabs } from "./tabs.js";

afterEach(cleanup);

describe("Dialog", () => {
  it("is named by its title, closes from its actions and gives the focus back", async () => {
    render(
      <DialogTrigger>
        <Button>Open</Button>
        <Dialog title="Rename" actions={(close) => <Button onPress={close}>Cancel</Button>}>
          Text
        </Dialog>
      </DialogTrigger>,
    );
    const trigger = screen.getByRole("button", { name: "Open" });
    await userEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: "Rename" }).textContent).toContain("Text");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("closes with Escape but not with a press outside, unless asked to", async () => {
    const onOpenChange = vi.fn();
    const dialog = (isDismissable: boolean) => (
      <Dialog
        isOpen
        isDismissable={isDismissable}
        onOpenChange={onOpenChange}
        title="Rename"
        actions={<Button>Save</Button>}
      >
        Text
      </Dialog>
    );
    const { rerender } = render(dialog(false));
    await userEvent.click(document.body);
    expect(onOpenChange).not.toHaveBeenCalled();
    screen.getByRole("button", { name: "Save" }).focus();
    await userEvent.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);

    rerender(dialog(true));
    await userEvent.click(document.body);
    expect(onOpenChange).toHaveBeenCalledTimes(2);
  });
});

describe("Menu", () => {
  it("runs the action of the chosen item and closes", async () => {
    const onAction = vi.fn();
    render(
      <MenuTrigger>
        <Button>More</Button>
        <Menu>
          <MenuItem onAction={onAction} variant="danger">
            Remove
          </MenuItem>
        </Menu>
      </MenuTrigger>,
    );
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Remove" }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("Tabs", () => {
  it("keeps what was typed in a hidden panel that stays mounted", async () => {
    render(
      <Tabs>
        <TabList aria-label="Languages">
          <Tab id="pl">PL</Tab>
          <Tab id="uk">UK</Tab>
        </TabList>
        <TabPanel id="pl" shouldForceMount>
          <input aria-label="Name" />
        </TabPanel>
        <TabPanel id="uk" shouldForceMount>
          Other
        </TabPanel>
      </Tabs>,
    );
    await userEvent.type(screen.getByLabelText("Name"), "abc");
    await userEvent.click(screen.getByRole("tab", { name: "UK" }));
    await userEvent.click(screen.getByRole("tab", { name: "PL" }));
    expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe("abc");
  });
});
