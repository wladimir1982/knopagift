import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { Button } from "./button.js";
import { Dialog } from "./dialog.js";
import { findOpen } from "./testing/find-open.js";
import { PL, UK } from "./testing/story-texts.js";
import { TextField } from "./text-field.js";

const meta = {
  component: Dialog,
  args: { isOpen: true, title: "Zmień nazwę", children: null, actions: null },
  play: async ({ args }) => {
    await findOpen(args.role ?? "dialog");
  },
} satisfies Meta<typeof Dialog>;
export default meta;
type Story = StoryObj<typeof meta>;

export const WithField: Story = {
  args: {
    children: <TextField label="Nazwa" />,
    actions: (
      <>
        <Button variant="secondary">Anuluj</Button>
        <Button>Zapisz</Button>
      </>
    ),
  },
};
export const Question: Story = {
  args: {
    role: "alertdialog",
    title: "Usunąć?",
    children: "Tej operacji nie można cofnąć.",
    actions: (
      <>
        <Button variant="secondary">Anuluj</Button>
        <Button variant="danger">Usuń</Button>
      </>
    ),
  },
};
/** Higher than the screen: the dialog scrolls. */
const long = (texts: typeof PL): Story["args"] => ({
  title: texts.label,
  children: Array.from({ length: 12 }, (_, index) => <p key={index}>{texts.hint}</p>),
  actions: (
    <>
      <Button variant="secondary">{texts.options[0]}</Button>
      <Button>{texts.action}</Button>
    </>
  ),
});
const playLong: Story["play"] = async () => {
  const dialog = await findOpen("dialog");
  const { top, bottom } = dialog.getBoundingClientRect();
  await expect(top).toBeGreaterThanOrEqual(0);
  await expect(dialog.scrollHeight).toBeGreaterThan(dialog.clientHeight);
  await expect(bottom).toBeLessThanOrEqual(window.innerHeight);
};
export const LongPolish: Story = { args: long(PL), play: playLong };
export const LongUkrainian: Story = {
  args: long(UK),
  play: playLong,
  globals: { locale: "uk" },
};
