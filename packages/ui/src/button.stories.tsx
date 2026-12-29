import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent } from "storybook/test";
import { Button } from "./button.js";
import { expectFocusRing } from "./testing/focus-ring.js";
import { PL, UK } from "./testing/story-texts.js";

const meta = { component: Button, args: { children: "Zapisz" } } satisfies Meta<typeof Button>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Primary: Story = {
  play: async ({ canvas }) => {
    await userEvent.tab();
    await expectFocusRing(canvas.getByRole("button"));
  },
};
export const Secondary: Story = { args: { variant: "secondary" } };
export const Danger: Story = { args: { variant: "danger", children: "Usuń" } };
export const Ghost: Story = { args: { variant: "ghost" } };
export const Disabled: Story = { args: { isDisabled: true } };
export const Pending: Story = { args: { isPending: true, pendingText: "W toku…" } };
export const LongPolish: Story = { args: { children: PL.action } };
export const LongUkrainian: Story = {
  args: { children: UK.action, variant: "secondary" },
  globals: { locale: "uk" },
};
