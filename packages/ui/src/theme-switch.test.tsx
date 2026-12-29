import { act, cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveToken, themeTokens } from "./testing/compiled-styles.js";
import { ThemeSwitch } from "./theme-switch.js";
import { THEME_COLORS, THEME_SCRIPT, THEME_STORAGE_KEY } from "./theme.js";

const labels = { legend: "Theme", light: "Light", dark: "Dark", system: "System" };
const radio = (name: string) => screen.getByRole<HTMLInputElement>("radio", { name });

/** What the CSS and the browser's toolbar see. The toolbar's colour ends in `ff`: see CHOSEN_COLORS. */
const applied = () => ({
  attribute: document.documentElement.getAttribute("data-theme"),
  toolbar: [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map(
    (meta) => meta.content,
  ),
});
const SYSTEM = { attribute: null, toolbar: [] };
const DARK = { attribute: "dark", toolbar: [`${THEME_COLORS.dark}ff`] };

function anotherTabStores(theme: string | null) {
  if (theme === null) localStorage.clear();
  else localStorage.setItem(THEME_STORAGE_KEY, theme);
  act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key: theme && THEME_STORAGE_KEY }));
  });
}

function resetDocument() {
  document.documentElement.removeAttribute("data-theme");
  document.head.replaceChildren();
}

// The choice is module state, as in a page: the storage event brings it back to the default.
afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  render(<ThemeSwitch labels={labels} />);
  anotherTabStores(null);
  cleanup();
  resetDocument();
});

describe("ThemeSwitch", () => {
  it("is a named group that follows the system by default", () => {
    render(<ThemeSwitch labels={labels} />);
    expect(screen.getByRole("group", { name: "Theme" })).toBeTruthy();
    expect(radio("System").checked).toBe(true);
    expect(applied()).toEqual(SYSTEM);
  });

  it("applies and remembers a choice, and forgets it for the system's scheme", async () => {
    render(<ThemeSwitch labels={labels} />);
    await userEvent.click(radio("Dark"));
    expect(radio("Dark").checked).toBe(true);
    expect(applied()).toEqual(DARK);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");

    await userEvent.click(radio("Light"));
    expect(applied()).toEqual({ attribute: "light", toolbar: [`${THEME_COLORS.light}ff`] });

    await userEvent.click(radio("System"));
    expect(applied()).toEqual(SYSTEM);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it("follows a choice made in another tab", () => {
    render(<ThemeSwitch labels={labels} />);
    anotherTabStores("dark");
    expect(radio("Dark").checked).toBe(true);
    expect(applied()).toEqual(DARK);
  });

  it("applies the choice again when a new root layout has reset the document", async () => {
    const { unmount } = render(<ThemeSwitch labels={labels} />);
    await userEvent.click(radio("Dark"));
    unmount();
    resetDocument();
    render(<ThemeSwitch labels={labels} />);
    expect(applied()).toEqual(DARK);
  });

  it("works when the browser blocks storage", async () => {
    const blocked = () => {
      throw new DOMException("blocked", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    render(<ThemeSwitch labels={labels} />);
    await userEvent.click(radio("Dark"));
    expect(radio("Dark").checked).toBe(true);
    expect(applied()).toEqual(DARK);
  });
});

describe("THEME_SCRIPT", () => {
  /** Runs it in the global scope, as a browser does. */
  const run = () => {
    (0, eval)(THEME_SCRIPT);
  };

  it.each(["light", "dark"] as const)("applies a stored %s theme before React starts", (theme) => {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
    run();
    expect(applied()).toEqual({ attribute: theme, toolbar: [`${THEME_COLORS[theme]}ff`] });
  });

  it.each([null, "system", "constructor"])("leaves the theme to the system for %s", (stored) => {
    if (stored !== null) localStorage.setItem(THEME_STORAGE_KEY, stored);
    run();
    expect(applied()).toEqual(SYSTEM);
  });

  it("leaves one toolbar colour after the switch takes over", async () => {
    localStorage.setItem(THEME_STORAGE_KEY, "light");
    run();
    render(<ThemeSwitch labels={labels} />);
    await userEvent.click(radio("Dark"));
    expect(applied()).toEqual(DARK);
  });

  it("can stand inside a <script> element", () => {
    expect(THEME_SCRIPT).not.toMatch(/<\/|<!--/);
  });
});

it("THEME_COLORS are the page backgrounds of the tokens", async () => {
  const { light, dark } = await themeTokens();
  expect(THEME_COLORS).toEqual({
    light: resolveToken(light, "--color-surface"),
    dark: resolveToken(new Map([...light, ...dark]), "--color-surface"),
  });
});
