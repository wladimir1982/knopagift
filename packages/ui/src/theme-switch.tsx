"use client";

import { useId, useLayoutEffect, useSyncExternalStore } from "react";
import { THEMES, applyTheme, getTheme, setTheme, subscribeToTheme, type Theme } from "./theme.js";

export interface ThemeSwitchProps {
  /** Texts in the page's language: the name of the group and of each choice. */
  labels: Record<"legend" | Theme, string>;
}

/** The server does not know the choice: it renders "system" for everyone. */
const serverTheme = (): Theme => "system";

/**
 * Light, dark or the system's scheme; remembered in this browser. Native radio buttons on purpose:
 * it is on every storefront page, and React Aria would be in the JavaScript of all of them.
 */
export function ThemeSwitch({ labels }: ThemeSwitchProps) {
  const name = useId();
  const theme = useSyncExternalStore(subscribeToTheme, getTheme, serverTheme);

  // React resets the attributes of <html> when it mounts another root layout, for example after a
  // change of language in the storefront; the script in <head> does not run again then.
  useLayoutEffect(() => applyTheme(getTheme()), []);

  return (
    <fieldset>
      <legend className="text-sm text-text-muted">{labels.legend}</legend>
      <div className="flex flex-wrap gap-x-4">
        {THEMES.map((option) => (
          <label key={option} className="flex min-h-target min-w-target items-center gap-2">
            <input
              type="radio"
              name={name}
              value={option}
              checked={theme === option}
              onChange={() => setTheme(option)}
              className="size-4 accent-accent"
            />
            {labels[option]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
