import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent } from "storybook/test";
import { Button } from "./button.js";
import { Menu, MenuItem, MenuTrigger } from "./menu.js";
import { findOpen } from "./testing/find-open.js";
import { expectFocusRing } from "./testing/focus-ring.js";
import { PL, UK } from "./testing/story-texts.js";

const meta = { component: Menu } satisfies Meta<typeof Menu>;
export default meta;
type Story = StoryObj<typeof meta>;

const story = (button: string, items: string[]): Story => ({
  render: () => (
    <MenuTrigger>
      <Button variant="secondary">{button}</Button>
      <Menu>
        {items.map((item, index) => (
          <MenuItem key={item} id={item} variant={index === 0 ? "danger" : "default"}>
            {item}
          </MenuItem>
        ))}
        <MenuItem id="disabled" isDisabled>
          —
        </MenuItem>
      </Menu>
    </MenuTrigger>
  ),
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole("button"));
    await findOpen("menu");
    await userEvent.keyboard("{ArrowDown}");
    await expectFocusRing(document.activeElement);
  },
});

export const Open = story("Więcej", ["Usuń", "Zmień nazwę"]);
export const LongPolish = story(PL.action, [PL.action, ...PL.options]);
export const LongUkrainian: Story = {
  ...story(UK.action, [UK.action, ...UK.options]),
  globals: { locale: "uk" },
};
