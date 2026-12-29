"use client";

import { THEME_SCRIPT } from "@knopagift/ui";

/**
 * Applies the stored theme before the first paint. The HTML has a plain inline script. In the
 * browser React creates the element again when the language changes, but never runs it, and warns
 * about that; another `type` there says it is intended (Next.js guide "Preventing flash").
 */
export function ThemeScript() {
  return (
    <script
      type={typeof window === "undefined" ? undefined : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }}
    />
  );
}
