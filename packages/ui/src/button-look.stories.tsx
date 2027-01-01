import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent } from "storybook/test";
import { buttonLook } from "./button-look.js";
import { expectFocusRing } from "./testing/focus-ring.js";
import { PL, UK } from "./testing/story-texts.js";

function Example({ variant, children }: { variant?: "primary" | "secondary"; children: string }) {
  return (
    <a href="#target" className={buttonLook({ variant })}>
      {children}
    </a>
  );
}

const meta = { component: Example, args: { children: "Dodaj" } } satisfies Meta<typeof Example>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Primary: Story = {
  play: async ({ canvas }) => {
    await userEvent.tab();
    await expectFocusRing(canvas.getByRole("link"));
  },
};
export const Secondary: Story = { args: { variant: "secondary" } };
export const LongPolish: Story = { args: { children: PL.action } };
export const LongUkrainian: Story = {
  args: { children: UK.action, variant: "secondary" },
  globals: { locale: "uk" },
};
