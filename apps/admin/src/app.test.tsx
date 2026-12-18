import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { messages } from "./i18n/messages";
import {
  ME,
  PASSKEYS,
  SIGN_IN,
  SIGN_IN_OPTIONS,
  assertion,
  fakeApi,
  json,
  me,
  problem,
  renderApp,
  requestOptions,
} from "./testing/harness";

vi.mock("@simplewebauthn/browser", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  browserSupportsWebAuthn: () => true,
  startAuthentication: () => Promise.resolve(assertion),
}));

const HEALTH = "GET /v1/public/health";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

describe("admin home", () => {
  it("renders the Ukrainian home page and reports the API as online", async () => {
    const api = fakeApi({ [ME]: json(me), [HEALTH]: json({ status: "ok" }) });
    renderApp("/");

    expect(await screen.findByRole("heading", { name: messages.home.title })).toBeTruthy();
    expect(await screen.findByText(messages.apiStatus.online)).toBeTruthy();
    expect(document.title).toContain(messages.home.title);
    // The session cookie belongs to another origin: without "include" the browser never sends it.
    expect(api.to(ME)[0]?.init).toMatchObject({ method: "GET", credentials: "include" });
  });

  it("reports the API as offline when the request fails", async () => {
    fakeApi({ [ME]: json(me), [HEALTH]: () => new Response(null, { status: 503 }) });
    renderApp("/");
    expect(await screen.findByText(messages.apiStatus.offline)).toBeTruthy();
  });
});

describe("route guard", () => {
  it("sends an unauthenticated admin to sign-in and back to the page they wanted", async () => {
    fakeApi({
      [ME]: () => problem(401, "unauthenticated"),
      [SIGN_IN_OPTIONS]: json(requestOptions),
      [SIGN_IN]: json(me),
      [PASSKEYS]: json({ items: [] }),
    });
    const app = renderApp("/settings/security?tab=keys#list");

    expect(await screen.findByRole("heading", { name: messages.signIn.title })).toBeTruthy();
    expect(app.router.state.location.search).toEqual({
      redirect: "/settings/security?tab=keys#list",
    });

    await userEvent.click(screen.getByRole("button", { name: messages.signIn.submit }));
    expect(await screen.findByRole("heading", { name: messages.security.title })).toBeTruthy();
    expect(app.location()).toBe("/settings/security?tab=keys#list");
  });

  it("keeps the page and offers a retry when the API cannot be reached", async () => {
    let online = false;
    fakeApi({
      [ME]: () => {
        if (!online) throw new TypeError("Failed to fetch");
        return Response.json(me);
      },
      [HEALTH]: json({ status: "ok" }),
    });
    const app = renderApp("/");

    expect((await screen.findByRole("alert")).textContent).toBe(messages.errors.network);
    expect(app.location()).toBe("/");

    online = true;
    await userEvent.click(screen.getByRole("button", { name: messages.common.retry }));
    expect(await screen.findByRole("heading", { name: messages.home.title })).toBeTruthy();
  });

  it("shows a Ukrainian page for an unknown address", async () => {
    fakeApi({ [ME]: json(me) });
    renderApp("/no-such-page");
    expect(
      await screen.findByRole("heading", { name: messages.common.notFoundTitle }),
    ).toBeTruthy();
  });
});

describe("a session that ends while a page is open", () => {
  it("leads to sign-in without reloading the page or touching browser storage (ADR-0003)", async () => {
    localStorage.setItem("draft", "local");
    sessionStorage.setItem("draft", "session");
    // jsdom has no IndexedDB, where drafts will live: any use of it would be recorded here.
    const indexedDb = { open: vi.fn(), deleteDatabase: vi.fn(), databases: vi.fn() };
    vi.stubGlobal("indexedDB", indexedDb);
    const unloaded = vi.fn();
    window.addEventListener("beforeunload", unloaded);
    const marker = document.createElement("meta");
    document.head.append(marker);

    fakeApi({
      [ME]: json(me),
      [PASSKEYS]: () => problem(401, "unauthenticated"),
      [SIGN_IN_OPTIONS]: json(requestOptions),
      [SIGN_IN]: json(me),
    });
    const app = renderApp("/settings/security");

    expect(await screen.findByRole("heading", { name: messages.signIn.title })).toBeTruthy();
    expect(app.router.state.location.search).toEqual({ redirect: "/settings/security" });

    expect(localStorage.getItem("draft")).toBe("local");
    expect(sessionStorage.getItem("draft")).toBe("session");
    for (const method of Object.values(indexedDb)) expect(method).not.toHaveBeenCalled();
    expect(unloaded).not.toHaveBeenCalled();
    expect(marker.isConnected).toBe(true);

    window.removeEventListener("beforeunload", unloaded);
    marker.remove();
  });

  it("asks the API who is signed in again after the next sign-in", async () => {
    fakeApi({
      [ME]: json(me),
      [PASSKEYS]: [() => problem(401, "unauthenticated"), json({ items: [] })],
      [SIGN_IN_OPTIONS]: json(requestOptions),
      [SIGN_IN]: json({ ...me, admin: { ...me.admin, displayName: "Інша Адміністраторка" } }),
    });
    renderApp("/settings/security");

    await userEvent.click(await screen.findByRole("button", { name: messages.signIn.submit }));
    await waitFor(() => expect(screen.getByText(/Інша Адміністраторка/)).toBeTruthy());
  });
});
