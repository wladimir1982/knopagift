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

function AuthenticatedLayout() {
  return (
    <>
      <nav aria-label={messages.nav.label}>
        <Link to="/">{messages.nav.home}</Link>
        <Link to="/settings/security">{messages.nav.security}</Link>
      </nav>
      <Outlet />
    </>
  );
}
