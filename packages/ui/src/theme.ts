// The theme choice (ADR-0012): light, dark, or the system's scheme. It lives in the browser only, so
// pages stay the same for everyone and cacheable (ADR-0002). `data-theme` on <html> carries an
// explicit choice to the CSS (styles/theme.css); without it the system decides.

export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_STORAGE_KEY = "knopagift-theme";

/** The page background of each theme, for `<meta name="theme-color">` and the PWA manifest. */
export const THEME_COLORS = { light: "#faf9f7", dark: "#161412" } as const;

/**
 * The same colours for the tag of an explicit choice, written differently on purpose: React finds
 * its own tags by `name` and `content` when it hydrates, and would take this one for one of them.
 */
const CHOSEN_COLORS = { light: `${THEME_COLORS.light}ff`, dark: `${THEME_COLORS.dark}ff` } as const;

/**
 * Runs in <head> before the first paint and applies the stored choice, as `applyTheme` does later.
 * It is a fixed text: a Content Security Policy can allow it by its hash. Written by hand, because
 * the source of a function changes with every bundler.
 */
export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem("${THEME_STORAGE_KEY}");if(t==="light"||t==="dark"){document.documentElement.setAttribute("data-theme",t);var m=document.createElement("meta");m.name="theme-color";m.setAttribute("data-chosen","");m.content=t==="dark"?"${CHOSEN_COLORS.dark}":"${CHOSEN_COLORS.light}";document.head.prepend(m)}}catch(e){}})()`;

/**
 * Applies a theme to the document. An app has two `theme-color` tags, one for each system scheme; an
 * explicit choice puts its own tag before them, because browsers use the first one that matches. The
 * app's tags stay as they are: the framework that wrote them may write them again at any time.
 */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"][data-chosen]');
  if (theme === "system") {
    root.removeAttribute("data-theme");
    meta?.remove();
    return;
  }
  root.setAttribute("data-theme", theme);
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "theme-color";
    meta.setAttribute("data-chosen", "");
    document.head.prepend(meta);
  }
  meta.content = CHOSEN_COLORS[theme];
}

function storedTheme(): Theme {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
}

/** Kept in memory too, so the switch works in a browser that blocks storage. */
let current: Theme | undefined;
const listeners = new Set<() => void>();

export function getTheme(): Theme {
  current ??= storedTheme();
  return current;
}

function change(theme: Theme): void {
  current = theme;
  applyTheme(theme);
  for (const listener of listeners) listener();
}

/** Applies the choice at once and remembers it in this browser. */
export function setTheme(theme: Theme): void {
  try {
    if (theme === "system") localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Storage is blocked or full: the choice lasts until the page is closed.
  }
  change(theme);
}

/** Another tab changed the theme; `key` is null when it cleared the whole storage. */
function onStorage(event: StorageEvent): void {
  if (event.key === THEME_STORAGE_KEY || event.key === null) change(storedTheme());
}

export function subscribeToTheme(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}
