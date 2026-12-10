import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch, configureApiClient } from "./http";

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch(response: Response) {
  const fetchMock = vi.fn((_url: string, _init?: RequestInit) => Promise.resolve(response));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("apiFetch", () => {
  // Runs first: the module-level configuration is still empty.
  it("refuses to call anything before configureApiClient", async () => {
    const fetchMock = stubFetch(Response.json({}));
    await expect(apiFetch("/v1/public/health")).rejects.toThrow(/not configured/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a relative base URL", () => {
    expect(() => configureApiClient({ baseUrl: "/api" })).toThrow();
  });

  it("joins the base URL, passes init through and returns the JSON body", async () => {
    configureApiClient({ baseUrl: "https://api.example.test/" });
    const fetchMock = stubFetch(Response.json({ status: "ok" }));
    const init = { method: "GET", next: { tags: ["home"] } } as RequestInit;

    await expect(apiFetch("/v1/public/health", init)).resolves.toEqual({ status: "ok" });
    expect(fetchMock).toHaveBeenCalledWith("https://api.example.test/v1/public/health", init);
  });

  it("throws ApiError with status and parsed body on a non-2xx response", async () => {
    configureApiClient({ baseUrl: "https://api.example.test" });
    const problem = { type: "about:blank", title: "Unavailable", status: 503 };
    stubFetch(
      new Response(JSON.stringify(problem), {
        status: 503,
        headers: { "content-type": "application/problem+json" },
      }),
    );

    const error: unknown = await apiFetch("/v1/public/health").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 503, body: problem });
  });
});
