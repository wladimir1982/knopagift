import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nProvider } from "@knopagift/ui";
import { RouterProvider, type RouterHistory } from "@tanstack/react-router";
import { Suspense, lazy, type ComponentType } from "react";
import { ApiError } from "./api";
import { isUnauthenticated } from "./auth/errors";
import { endSession } from "./auth/session";
import { createAppRouter } from "./router";

const MAX_RETRIES = 2;

/**
 * Loaded after the first page, because it brings React Aria. When that fails, the app goes on without
 * toasts instead of showing nothing at all.
 */
const Toasts = lazy<ComponentType>(() =>
  import("./components/toasts").catch(() => ({ default: () => null })),
);

/** The query client and the router, wired so that a lost session anywhere leads to sign-in. */
export function createApp(history?: RouterHistory) {
  let leaving = false;

  /** A 401 from any query or mutation: sign in, then return to the page that was open. */
  function onError(error: unknown): void {
    // Several requests often fail together; the first one is enough.
    if (leaving || !isUnauthenticated(error)) return;
    leaving = true;
    void endSession({ queryClient, router }, router.state.location.href).finally(() => {
      leaving = false;
    });
  }

  const mutationCache: MutationCache = new MutationCache({
    onError: (error, _variables, _result, mutation) => {
      // Starting or ending a session clears this cache, but a running request still finishes. Its
      // late 401 is about the previous session and must not end the current one.
      if (mutationCache.getAll().some((current) => current.mutationId === mutation.mutationId))
        onError(error);
    },
  });
  const queryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        if (!query.meta?.handlesUnauthenticated) onError(error);
      },
    }),
    mutationCache,
    defaultOptions: {
      // "always": without a connection a request fails and says so, instead of waiting silently.
      mutations: { networkMode: "always" },
      queries: {
        networkMode: "always",
        // Repeating a request the API refused (4xx) would only use up its rate limit.
        retry: (failures, error) =>
          failures < MAX_RETRIES && !(error instanceof ApiError && error.status < 500),
      },
    },
  });
  const router = createAppRouter({ queryClient }, history);
  return { queryClient, router };
}

export function App({ queryClient, router }: ReturnType<typeof createApp>) {
  return (
    <I18nProvider locale="uk">
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
      <Suspense>
        <Toasts />
      </Suspense>
    </I18nProvider>
  );
}
