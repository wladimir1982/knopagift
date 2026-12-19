// Test support: the whole app in memory, with the API faked at `fetch` and WebAuthn faked at
// `@simplewebauthn/browser` (each test file calls `vi.mock` itself, because the call is hoisted).
import type { ErrorCode } from "@knopagift/contracts";
import { createMemoryHistory } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { vi } from "vitest";
import { App, createApp } from "../app";
import { API_URL } from "../env";

type Handler = (body: unknown) => Response | Promise<Response>;

/** An `application/problem+json` answer, as the API sends it. */
export function problem(status: number, code: ErrorCode): Response {
  return new Response(JSON.stringify({ type: "about:blank", title: code, status, code }), {
    status,
    headers: { "content-type": "application/problem+json" },
  });
}

export const noContent = () => new Response(null, { status: 204 });

export interface ApiCall {
  route: string;
  body: unknown;
  init: RequestInit | undefined;
}

/**
 * Fakes the API. Routes are `"METHOD /path"`; a list of handlers answers one request each, the last
 * one every further request. An unknown route fails like a lost connection.
 */
export function fakeApi(routes: Record<string, Handler | Handler[]>) {
  const calls: ApiCall[] = [];
  const queues = new Map(
    Object.entries(routes).map(([route, handlers]) => [
      route,
      Array.isArray(handlers) ? [...handlers] : [handlers],
    ]),
  );
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const route = `${init?.method ?? "GET"} ${url.replace(API_URL, "")}`;
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ route, body, init });
    const queue = queues.get(route);
    const handler = queue && queue.length > 1 ? queue.shift() : queue?.[0];
    if (!handler) throw new TypeError(`Failed to fetch ${route}`);
    return handler(body);
  });
  return {
    calls,
    to: (route: string) => calls.filter((call) => call.route === route),
  };
}

export function renderApp(path: string) {
  const app = createApp(createMemoryHistory({ initialEntries: [path] }));
  render(<App {...app} />);
  return { ...app, location: () => app.router.state.location.href };
}

export const ME = "GET /v1/admin/auth/me";
export const PASSKEYS = "GET /v1/admin/auth/passkeys";
export const SIGN_IN_OPTIONS = "POST /v1/admin/auth/sign-in/options";
export const SIGN_IN = "POST /v1/admin/auth/sign-in/verify";
export const STEP_UP_OPTIONS = "POST /v1/admin/auth/step-up/options";
export const STEP_UP = "POST /v1/admin/auth/step-up/verify";

export const me = {
  admin: {
    id: "0198c5a0-0000-7000-8000-000000000001",
    email: "admin@example.test",
    displayName: "Тестова Адміністраторка",
  },
  session: { expiresAt: "2027-01-18T10:00:00.000Z", stepUpValidUntil: null },
};

export const requestOptions = { challenge: "request-challenge", rpId: "localhost" };
export const creationOptions = {
  rp: { id: "localhost", name: "KnopaGift Admin" },
  user: { id: "dXNlcg", name: me.admin.email, displayName: me.admin.displayName },
  challenge: "creation-challenge",
  pubKeyCredParams: [{ type: "public-key" as const, alg: -7 }],
};

/** What the faked browser returns; the API is faked too, so the content is never verified. */
export const assertion = {
  id: "credential",
  rawId: "credential",
  type: "public-key" as const,
  response: { clientDataJSON: "Y2xpZW50", authenticatorData: "ZGF0YQ", signature: "c2ln" },
  clientExtensionResults: {},
};
export const attestation = {
  id: "new-credential",
  rawId: "new-credential",
  type: "public-key" as const,
  response: { clientDataJSON: "Y2xpZW50", attestationObject: "b2JqZWN0" },
  clientExtensionResults: {},
};

export const json = (body: unknown) => () => Response.json(body);
