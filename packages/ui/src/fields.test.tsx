import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Checkbox } from "./checkbox.js";
import { ComboBox } from "./combo-box.js";
import { I18nProvider } from "./i18n-provider.js";
import { NumberField } from "./number-field.js";
import { RadioGroup } from "./radio-group.js";
import { Select } from "./select.js";
import { TextArea, TextField } from "./text-field.js";

afterEach(cleanup);

/** The texts read together with an element. */
const description = (element: HTMLElement) =>
  (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent)
    .join(" ");

describe("TextField", () => {
  it("gives the value to onChange and the input to the ref", async () => {
    const onChange = vi.fn();
    const ref = createRef<HTMLInputElement>();
    render(<TextField label="Name" value="" onChange={onChange} ref={ref} />);
    await userEvent.type(screen.getByLabelText("Name"), "a");
    expect(onChange).toHaveBeenCalledWith("a");
    expect(ref.current).toBe(screen.getByLabelText("Name"));
  });

  it("reads the hint and the error with the input, and announces the error", () => {
    const { rerender } = render(<TextField label="Name" hint="As on the label" />);
    const input = screen.getByLabelText("Name");
    expect(description(input)).toBe("As on the label");
    expect(input.getAttribute("aria-invalid")).toBeNull();

    rerender(<TextField label="Name" hint="As on the label" error="Too long" />);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(description(input)).toContain("As on the label");
    expect(description(input)).toContain("Too long");
    expect(screen.getByRole("alert").textContent).toBe("Too long");
  });

  it("leaves validation to the form: a required field has no browser message", () => {
    render(<TextArea label="Story" requiredText="required" />);
    const input = screen.getByRole<HTMLTextAreaElement>("textbox");
    expect(input.required).toBe(false);
    expect(input.getAttribute("aria-required")).toBe("true");
  });
});

describe("a required field", () => {
  const options = [{ id: "a", label: "A" }];
  it.each([
    ["TextField", <TextField key="" label="Name" requiredText="обов'язкове" />, "textbox"],
    ["TextArea", <TextArea key="" label="Name" requiredText="обов'язкове" />, "textbox"],
    ["NumberField", <NumberField key="" label="Name" requiredText="обов'язкове" />, "textbox"],
    ["Checkbox", <Checkbox key="" label="Name" requiredText="обов'язкове" />, "checkbox"],
    [
      "RadioGroup",
      <RadioGroup key="" label="Name" requiredText="обов'язкове" options={options} />,
      "radiogroup",
    ],
    [
      "Select",
      <Select key="" label="Name" requiredText="обов'язкове" options={options} />,
      "button",
    ],
    [
      "ComboBox",
      <ComboBox key="" label="Name" requiredText="обов'язкове" options={options} />,
      "combobox",
    ],
  ])("%s shows an asterisk and reads the text instead of it", (_, field, role) => {
    render(field);
    expect(screen.getByText("*").getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByRole(role, { name: /Name обов'язкове/ })).toBeTruthy();
  });

  it("has no mark without the text", () => {
    render(<TextField label="Name" />);
    expect(screen.queryByText("*")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Name" })).toBeTruthy();
  });
});

describe("NumberField", () => {
  it("reports an emptied field as null, not NaN", async () => {
    const onChange = vi.fn();
    render(<NumberField label="Stock" value={3} onChange={onChange} />);
    await userEvent.clear(screen.getByRole("textbox"));
    await userEvent.tab();
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("keeps its value when the page is scrolled over it", async () => {
    const onChange = vi.fn();
    render(<NumberField label="Stock" value={3} onChange={onChange} />);
    const input = screen.getByRole("textbox");
    await userEvent.click(input);
    fireEvent.wheel(input, { deltaY: 100 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("shows null as an empty field", () => {
    render(<NumberField label="Stock" value={null} />);
    expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe("");
  });

  it.each([
    ["uk", "2,5"],
    ["pl", "2,5"],
    ["en", "2.5"],
  ])("reads and writes numbers as in %s", async (locale, typed) => {
    const onChange = vi.fn();
    render(
      <I18nProvider locale={locale}>
        <NumberField label="Size" onChange={onChange} />
      </I18nProvider>,
    );
    const input = screen.getByRole<HTMLInputElement>("textbox");
    await userEvent.type(input, typed);
    await userEvent.tab();
    expect(onChange).toHaveBeenCalledWith(2.5);
    expect(input.value).toBe(typed);
  });
});

describe("Checkbox", () => {
  it("reads the hint and the error with the checkbox", async () => {
    const onChange = vi.fn();
    render(<Checkbox label="Required" hint="For buyers" error="Choose" onChange={onChange} />);
    const input = screen.getByRole("checkbox", { name: "Required" });
    expect(description(input)).toContain("For buyers");
    expect(description(input)).toContain("Choose");
    await userEvent.click(input);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe("RadioGroup", () => {
  const options = [
    { id: "photo", label: "Photo" },
    { id: "edited", label: "Edited" },
  ] as const;

  it("starts without a choice and gives the first option to the ref", async () => {
    const onChange = vi.fn();
    const ref = createRef<HTMLInputElement>();
    render(
      <RadioGroup label="Kind" options={options} value={null} onChange={onChange} ref={ref} />,
    );
    const radios = screen.getAllByRole<HTMLInputElement>("radio");
    expect(radios.map((radio) => radio.checked)).toEqual([false, false]);
    expect(ref.current).toBe(radios[0]);
    await userEvent.click(screen.getByRole("radio", { name: "Edited" }));
    expect(onChange).toHaveBeenCalledWith("edited");
  });
});
