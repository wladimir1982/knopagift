import type { ReactNode } from "react";

/** A row of buttons and links; every link in it is as easy to tap as a button. */
export function Actions({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 *:[a]:inline-flex *:[a]:min-h-target *:[a]:items-center">
      {children}
    </div>
  );
}
