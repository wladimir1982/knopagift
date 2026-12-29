import { useEffect, useRef } from "react";

/**
 * An error announced at once and focused, so keyboard and screen-reader users land on it. Give it a
 * new `key` to announce the same text again after another attempt.
 */
export function ErrorMessage({ children }: { children: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <p ref={ref} role="alert" tabIndex={-1} className="text-danger">
      {children}
    </p>
  );
}

/** A live region for progress and success. Keep it mounted: only changes of its text are read. */
export function StatusMessage({ children }: { children?: string | undefined }) {
  return (
    <p role="status" className="empty:my-0">
      {children}
    </p>
  );
}
