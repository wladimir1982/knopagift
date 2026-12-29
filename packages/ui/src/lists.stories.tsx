import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen, userEvent } from "storybook/test";
import { ComboBox } from "./combo-box.js";
import { Select } from "./select.js";
import { findOpen } from "./testing/find-open.js";
import { expectFocusRing } from "./testing/focus-ring.js";
import { PL, UK } from "./testing/story-texts.js";

/** Select and ComboBox. The open list is a part of the story, so it is checked too. */
const meta = { title: "Lists" } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const options = (labels: string[]) =>
  labels.map((label, index) => ({ id: `${index}`, label, isDisabled: index === 2 }));
const SHORT = options(["Pierwsza", "Druga", "Trzecia"]);

const open: Story["play"] = async ({ canvas }) => {
  await userEvent.click(canvas.getByRole("button"));
  await findOpen("listbox");
};

export const Closed: Story = {
  render: () => (
    <div style={{ display: "grid", gap: "1.5rem" }}>
      <Select label="Lista" options={SHORT} />
      <Select label="Lista" options={SHORT} defaultValue="0" />
      <Select label="Lista" options={SHORT} error="Błędna wartość" />
      <Select label="Lista" options={SHORT} isDisabled />
      <ComboBox label="Lista z szukaniem" options={SHORT} />
      <ComboBox label="Lista z szukaniem" options={SHORT} defaultValue="0" />
      <ComboBox label="Lista z szukaniem" options={SHORT} error="Błędna wartość" />
      <ComboBox label="Lista z szukaniem" options={SHORT} isDisabled />
    </div>
  ),
};

export const SelectOpen: Story = {
  render: () => <Select label="Lista" options={SHORT} defaultValue="1" />,
  play: open,
};
export const SelectWithKeyboard: Story = {
  render: () => <Select label="Lista" options={SHORT} />,
  play: async ({ canvas }) => {
    await userEvent.tab();
    await expectFocusRing(canvas.getByRole("button"));
    await userEvent.keyboard("{ArrowDown}");
    await findOpen("listbox");
    await expectFocusRing(await screen.findByRole("option", { name: "Pierwsza" }));
  },
};
export const SelectLongPolish: Story = {
  render: () => (
    <Select
      label={PL.label}
      hint={PL.hint}
      error={PL.error}
      requiredText={PL.required}
      options={options(PL.options)}
      defaultValue="0"
    />
  ),
  play: open,
};
export const SelectLongUkrainian: Story = {
  render: () => (
    <Select
      label={UK.label}
      hint={UK.hint}
      error={UK.error}
      requiredText={UK.required}
      options={options(UK.options)}
      defaultValue="2"
    />
  ),
  play: open,
  globals: { locale: "uk" },
};

export const ComboBoxOpen: Story = {
  render: () => <ComboBox label="Lista z szukaniem" options={SHORT} />,
  play: open,
};
export const ComboBoxLongPolish: Story = {
  render: () => (
    <ComboBox
      label={PL.label}
      hint={PL.hint}
      error={PL.error}
      requiredText={PL.required}
      options={options(PL.options)}
    />
  ),
  play: open,
};
export const ComboBoxLongUkrainian: Story = {
  render: () => (
    <ComboBox
      label={UK.label}
      hint={UK.hint}
      error={UK.error}
      requiredText={UK.required}
      options={options(UK.options)}
    />
  ),
  play: open,
  globals: { locale: "uk" },
};
