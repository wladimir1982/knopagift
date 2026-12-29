import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { FileDropZone } from "./file-drop-zone.js";
import { PL, UK } from "./testing/story-texts.js";

const meta = {
  component: FileDropZone,
  args: { label: "Upuść pliki tutaj", buttonLabel: "Wybierz pliki", onFiles: fn() },
} satisfies Meta<typeof FileDropZone>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { args: { hint: "Pliki graficzne", accept: ["image/*"] } };
export const Disabled: Story = { args: { isDisabled: true } };
export const LongPolish: Story = {
  args: { label: PL.label, hint: PL.hint, buttonLabel: PL.action },
};
export const LongUkrainian: Story = {
  args: { label: UK.label, hint: UK.hint, buttonLabel: UK.action },
  globals: { locale: "uk" },
};
