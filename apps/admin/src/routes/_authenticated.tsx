import { Link, Outlet, createFileRoute, redirect } from "@tanstack/react-router";
import { isUnauthenticated } from "../auth/errors";
import { redirectSearch } from "../auth/redirect";
import { meQueryOptions } from "../auth/session";
import { messages } from "../i18n/messages";

/**
 * Every page under this layout needs a session; new admin pages go into `routes/_authenticated/`.
 * The guard is for navigation only: the API checks every request itself (ADR-0006).
 */
export const Route = createFileRoute("/_authenticated")({
  beforeLoad: async ({ context, location }) => {
    try {
      return { me: await context.queryClient.ensureQueryData(meQueryOptions) };
    } catch (error) {
      if (!isUnauthenticated(error)) throw error;
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- how TanStack Router redirects
      throw redirect({
        to: "/sign-in",
        search: redirectSearch({ redirect: location.href }),
        replace: true,
      });
    }
  },
  component: AuthenticatedLayout,
});

/** The current page is marked by weight, not by colour alone. */
const NAV_LINK =
  "inline-flex min-h-target min-w-target items-center aria-[current=page]:font-semibold";

function AuthenticatedLayout() {
  return (
    <>
      <nav aria-label={messages.nav.label} className="flex flex-wrap items-center gap-x-4">
        <Link to="/" activeOptions={{ exact: true }} className={NAV_LINK}>
          {messages.nav.home}
        </Link>
        <Link to="/products" activeOptions={{ includeSearch: false }} className={NAV_LINK}>
          {messages.nav.products}
        </Link>
        <Link to="/settings/security" className={NAV_LINK}>
          {messages.nav.security}
        </Link>
      </nav>
      <Outlet />
    </>
  );
}
