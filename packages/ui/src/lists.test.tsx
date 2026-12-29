import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ComboBox } from "./combo-box.js";
import { I18nProvider } from "./i18n-provider.js";
import { Select } from "./select.js";

afterEach(cleanup);

const options = [
  { id: "toys", label: "Іграшки" },
  { id: "scarves", label: "Шарфи" },
] as const;

const names = () => screen.queryAllByRole("option").map((option) => option.textContent);

describe("Select", () => {
  it("gives the id of the chosen option and the button to the ref", async () => {
    const onChange = vi.fn();
    const ref = createRef<HTMLButtonElement>();
    render(
      <Select label="Category" options={options} value={null} onChange={onChange} ref={ref} />,
    );
    expect(ref.current).toBe(screen.getByRole("button"));
    await userEvent.click(screen.getByRole("button"));
    await userEvent.click(screen.getByRole("option", { name: "Шарфи" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith("scarves");
  });

  it("asks for a choice in the language of the page", () => {
    render(
      <I18nProvider locale="uk">
        <Select label="Категорія" options={options} />
      </I18nProvider>,
    );
    expect(screen.getByRole("button").textContent).toMatch(/[а-яії]/i);
  });
});

describe("ComboBox", () => {
  it("finds options by a part of the name, whatever its case", async () => {
    const onChange = vi.fn();
    render(<ComboBox label="Category" options={options} onChange={onChange} />);
    await userEvent.type(screen.getByRole("combobox"), "шар");
    expect(names()).toEqual(["Шарфи"]);
    await userEvent.click(screen.getByRole("option"));
    expect(onChange).toHaveBeenLastCalledWith("scarves");
  });

  it("reports null when the text is cleared", async () => {
    const onChange = vi.fn();
    render(<ComboBox label="Category" options={options} defaultValue="toys" onChange={onChange} />);
    const input = screen.getByRole<HTMLInputElement>("combobox");
    expect(input.value).toBe("Іграшки");
    await userEvent.clear(input);
    await userEvent.tab();
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});
