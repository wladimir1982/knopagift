import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch, configureApiClient, resetApiClientForTests } from "./http";

const BASE_URL = "https://api.example.test";

beforeEach(() => {
  configureApiClient({ baseUrl: BASE_URL });
});

afterEach(() => {
  resetApiClientForTests();
  vi.unstubAllGlobals();
});

function stubFetch(response: Response) {
  const fetchMock = vi.fn((_url: string, _init?: RequestInit) => Promise.resolve(response));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function caught(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

describe("configureApiClient", () => {
  it("rejects relative URLs and URLs with a query string or fragment", () => {
    expect(() => configureApiClient({ baseUrl: "/api" })).toThrow();
    expect(() => configureApiClient({ baseUrl: `${BASE_URL}?a=1` })).toThrow(/query string/);
    expect(() => configureApiClient({ baseUrl: `${BASE_URL}#x` })).toThrow(/fragment/);
  });
});

describe("apiFetch", () => {
  it("refuses to call anything before configureApiClient", async () => {
    resetApiClientForTests();
    const fetchMock = stubFetch(Response.json({}));
    await expect(apiFetch("/v1/public/health")).rejects.toThrow(/not configured/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("joins the base URL, passes init through and returns the JSON body", async () => {
    configureApiClient({ baseUrl: `${BASE_URL}/` });
    const fetchMock = stubFetch(Response.json({ status: "ok" }));
    const init = { method: "GET", next: { tags: ["home"] } } as RequestInit;

    await expect(apiFetch("/v1/public/health", init)).resolves.toEqual({ status: "ok" });
    expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/v1/public/health`, init);
  });

  it("adds no credentials unless the app configures them", async () => {
    const fetchMock = stubFetch(Response.json({}));
    await apiFetch("/v1/public/health", { method: "GET" });
    expect(fetchMock.mock.calls[0]?.[1]).toStrictEqual({ method: "GET" });
  });

  it("sends the configured credentials with every request", async () => {
    configureApiClient({ baseUrl: BASE_URL, credentials: "include" });
    const fetchMock = stubFetch(Response.json({}));
    await apiFetch("/v1/admin/auth/me", { method: "GET" });
    expect(fetchMock.mock.calls[0]?.[1]).toStrictEqual({ method: "GET", credentials: "include" });
  });

  it("lets a request override the configured credentials", async () => {
    configureApiClient({ baseUrl: BASE_URL, credentials: "include" });
    const fetchMock = stubFetch(Response.json({}));
    await apiFetch("/v1/public/health", { credentials: "omit" });
    expect(fetchMock.mock.calls[0]?.[1]).toStrictEqual({ credentials: "omit" });
  });

  it("throws ApiError with status and parsed body on a non-2xx response", async () => {
    const problem = { type: "about:blank", title: "Unavailable", status: 503 };
    stubFetch(
      new Response(JSON.stringify(problem), {
        status: 503,
        headers: { "content-type": "application/problem+json" },
      }),
    );

    const error = await caught(apiFetch("/v1/public/health"));
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 503, body: problem });
  });

  it("keeps the status when an error response is not valid JSON", async () => {
    const html = "<html><body>Bad gateway</body></html>";
    stubFetch(new Response(html, { status: 502, headers: { "content-type": "application/json" } }));

    const error = await caught(apiFetch("/v1/public/health"));
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 502, body: html });
  });

  it("throws on a successful response with an invalid JSON body", async () => {
    stubFetch(new Response("{", { status: 200, headers: { "content-type": "application/json" } }));
    await expect(apiFetch("/v1/public/health")).rejects.toThrow(SyntaxError);
  });
});
