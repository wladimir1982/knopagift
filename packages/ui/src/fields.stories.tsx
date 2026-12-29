import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent } from "storybook/test";
import { Checkbox } from "./checkbox.js";
import { NumberField } from "./number-field.js";
import { RadioGroup } from "./radio-group.js";
import { Switch } from "./switch.js";
import { expectFocusRing } from "./testing/focus-ring.js";
import { PL, UK } from "./testing/story-texts.js";
import { TextArea, TextField } from "./text-field.js";

/** The fields next to each other, as in a form: their heights, gaps and states must match. */
const meta = { title: "Fields" } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

type Texts = Pick<typeof PL, "label" | "hint" | "required" | "error" | "value" | "options">;

const SHORT: Texts = {
  label: "Etykieta",
  hint: "Podpowiedź",
  required: "wymagane",
  error: "Błędna wartość",
  value: "Wartość",
  options: ["Pierwsza", "Druga", "Trzecia"],
};

const options = (texts: Texts) => texts.options.map((label, index) => ({ id: `${index}`, label }));

interface FormProps {
  texts: Texts;
  invalid?: boolean;
  isDisabled?: boolean;
  isRequired?: boolean;
}

function Form({ texts, invalid = false, isDisabled = false, isRequired = false }: FormProps) {
  const shared = { ...texts, error: invalid ? texts.error : undefined, isDisabled };
  const { label, hint, error } = shared;
  const requiredText = isRequired ? texts.required : undefined;
  const field = { label, hint, error, isDisabled, requiredText };
  return (
    <div style={{ display: "grid", gap: "1.5rem" }}>
      <TextField {...field} defaultValue={texts.value} />
      <TextField {...field} placeholder={texts.value} />
      <TextArea {...field} defaultValue={texts.value} />
      <NumberField {...field} defaultValue={1234567.5} />
      <Checkbox {...field} />
      <Checkbox {...field} defaultSelected />
      <Checkbox {...field} isIndeterminate />
      <Switch label={label} hint={hint} isDisabled={isDisabled} />
      <Switch label={label} hint={hint} isDisabled={isDisabled} defaultSelected />
      <RadioGroup {...field} options={options(texts)} defaultValue="1" />
    </div>
  );
}

export const Default: Story = { render: () => <Form texts={SHORT} /> };
export const Invalid: Story = { render: () => <Form texts={SHORT} invalid /> };
export const Required: Story = { render: () => <Form texts={SHORT} isRequired /> };
export const Disabled: Story = { render: () => <Form texts={SHORT} isDisabled /> };
export const LongPolish: Story = { render: () => <Form texts={PL} invalid isRequired /> };
export const LongUkrainian: Story = {
  render: () => <Form texts={UK} invalid isRequired />,
  globals: { locale: "uk" },
};

/** The input of a checkbox, a switch or a radio button is hidden: its label shows the focus. */
export const KeyboardFocus: Story = {
  render: () => (
    <>
      <TextField label="Etykieta" />
      <Checkbox label="Pole wyboru" />
      <Switch label="Przełącznik" />
      <RadioGroup label="Grupa" options={options(SHORT)} />
    </>
  ),
  play: async ({ canvas }) => {
    await userEvent.tab();
    await expectFocusRing(canvas.getByRole("textbox"));
    for (const role of ["checkbox", "switch"] as const) {
      await userEvent.tab();
      const input = canvas.getByRole(role);
      await expect(input).toHaveFocus();
      await expectFocusRing(input.closest("label"));
    }
    await userEvent.tab();
    await expectFocusRing(canvas.getByRole("radio", { name: "Pierwsza" }).closest("label"));
  },
};
