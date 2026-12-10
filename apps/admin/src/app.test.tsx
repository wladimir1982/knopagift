import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { API_URL } from "./env";
import { messages } from "./i18n/messages";
import { createAppRouter } from "./router";

function renderApp() {
  const queryClient = new QueryClient();
  const router = createAppRouter({ queryClient }, createMemoryHistory({ initialEntries: ["/"] }));
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("admin home", () => {
  it("renders the Ukrainian home page and reports the API as online", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(Response.json({ status: "ok" })));
    vi.stubGlobal("fetch", fetchMock);

    renderApp();

    expect(await screen.findByRole("heading", { name: messages.home.title })).toBeTruthy();
    expect(await screen.findByText(messages.apiStatus.online)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(
      `${API_URL}/v1/public/health`,
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("reports the API as offline when the request fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(null, { status: 503 }))),
    );

    renderApp();

    expect(await screen.findByText(messages.apiStatus.offline)).toBeTruthy();
  });
});
