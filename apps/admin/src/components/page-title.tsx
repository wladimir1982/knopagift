import { useEffect, useRef } from "react";
import { messages } from "../i18n/messages";

/**
 * The page heading. Sets the document title and takes the focus when the page or the step opens,
 * which a single-page app must do itself: without it a screen reader stays silent.
 */
export function PageTitle({ children }: { children: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = `${children} · ${messages.app.shortName}`;
    ref.current?.focus();
  }, [children]);
  return (
    <h1 ref={ref} tabIndex={-1}>
      {children}
    </h1>
  );
}
