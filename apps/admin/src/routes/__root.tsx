import { ThemeSwitch } from "@knopagift/ui";
import { Outlet, createRootRouteWithContext } from "@tanstack/react-router";
import { messages } from "../i18n/messages";
import type { RouterContext } from "../router";

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
});

function RootLayout() {
  return (
    // Labels and e-mail addresses are typed by people: long ones wrap instead of scrolling.
    <div className="mx-auto max-w-page p-4 wrap-anywhere">
      <main>
        <Outlet />
      </main>
      <footer className="mt-12 border-t border-border pt-4">
        <ThemeSwitch labels={messages.theme} />
      </footer>
    </div>
  );
}
