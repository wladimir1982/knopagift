// The signed-in admin in the client: who it is (the `me` query), and what happens when a session
// starts or ends. The session itself is an HttpOnly cookie this code never sees (ADR-0006).
import type { QueryClient } from "@tanstack/react-query";
import type { RegisteredRouter } from "@tanstack/react-router";
import { getAdminAuthMeQueryOptions, type AdminMeResponseDtoOutput } from "../api";
import { safeRedirect } from "./redirect";

/**
 * Only the route guard fetches this query, and it handles a 401 itself (`handlesUnauthenticated`).
 * No retries: without a connection the admin sees the message and a button at once. Without
 * observers it leaves the cache after a few minutes, so the guard asks the API again.
 */
export const meQueryOptions = getAdminAuthMeQueryOptions({
  query: { staleTime: Infinity, retry: false, meta: { handlesUnauthenticated: true } },
});

interface App {
  queryClient: QueryClient;
  router: RegisteredRouter;
}

/** After signing in or enrolling: remembers the admin and opens the page they wanted. */
export function startSession(
  { queryClient, router }: App,
  me: AdminMeResponseDtoOutput,
  redirect: string | undefined,
): void {
  // Nothing cached for a previous admin may be shown to this one. Mutations too: see createApp.
  queryClient.clear();
  queryClient.setQueryData(meQueryOptions.queryKey, me);
  router.history.replace(safeRedirect(redirect));
}

/**
 * After signing out, or when the API answers that the session is gone: opens the sign-in page.
 * This is a client-side navigation on purpose. The page is not reloaded and no browser storage is
 * touched, so autosaved drafts survive (ADR-0003).
 */
export async function endSession({ queryClient, router }: App, returnTo?: string): Promise<void> {
  queryClient.removeQueries({ queryKey: meQueryOptions.queryKey });
  const redirect = safeRedirect(returnTo);
  await router.navigate({
    to: "/sign-in",
    search: redirect === "/" ? {} : { redirect },
    replace: true,
  });
  // Only now: the previous page is gone, so nothing on screen loses its data.
  queryClient.clear();
}
