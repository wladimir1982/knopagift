import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { format } from "./i18n/format";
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

const passkey = {
  id: "0198c5a0-0000-7000-8000-00000000000a",
  label: "Телефон",
  backedUp: true,
  transports: ["internal"],
  createdAt: "2026-12-11T10:00:00.000Z",
  lastUsedAt: null,
};
const RENAME = `PATCH /v1/admin/auth/passkeys/${passkey.id}`;
const unauthenticated = () => problem(401, "unauthenticated");

/**
 * Records every reload or navigation to another document. jsdom implements neither; it only reports
 * the attempt to its virtual console, which Vitest exposes through the global `jsdom`.
 */
function recordPageLoads(): string[] {
  const attempts: string[] = [];
  const { virtualConsole } = (globalThis as unknown as { jsdom: JsdomGlobal }).jsdom;
  virtualConsole.on("jsdomError", (error) => attempts.push(error.message));
  return attempts;
}

interface JsdomGlobal {
  virtualConsole: { on(event: "jsdomError", listener: (error: Error) => void): void };
}

function deferred() {
  let resolve: (response: Response) => void = () => {};
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function rename() {
  const name = format(messages.security.renameLabel, { label: passkey.label });
  await userEvent.click(await screen.findByRole("button", { name }));
  await userEvent.click(await screen.findByRole("button", { name: messages.common.save }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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
    const pageLoads = recordPageLoads();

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
    expect(pageLoads).toEqual([]);

    // Proves the recorder works: without this, the check above could pass for any code.
    window.location.reload();
    expect(pageLoads).toHaveLength(1);
  });

  it("is noticed by a change, not only by loading a page", async () => {
    fakeApi({ [ME]: json(me), [PASSKEYS]: json({ items: [passkey] }), [RENAME]: unauthenticated });
    const app = renderApp("/settings/security");
    await rename();

    expect(await screen.findByRole("heading", { name: messages.signIn.title })).toBeTruthy();
    expect(app.router.state.location.search).toEqual({ redirect: "/settings/security" });
  });

  it("opens sign-in once when several requests fail together", async () => {
    const [list, change] = [deferred(), deferred()];
    fakeApi({
      [ME]: json(me),
      [PASSKEYS]: [json({ items: [passkey] }), () => list.promise],
      [RENAME]: () => change.promise,
    });
    const app = renderApp("/settings/security");
    await rename();
    const navigate = vi.spyOn(app.router, "navigate");
    void app.queryClient.invalidateQueries({ queryKey: ["/v1/admin/auth/passkeys"] });
    list.resolve(unauthenticated());
    change.resolve(unauthenticated());

    expect(await screen.findByRole("heading", { name: messages.signIn.title })).toBeTruthy();
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(app.router.state.location.search).toEqual({ redirect: "/settings/security" });
  });

  it("does not end the next session with a late answer about the previous one", async () => {
    const change = deferred();
    fakeApi({
      [ME]: json(me),
      [PASSKEYS]: [json({ items: [passkey] }), unauthenticated, json({ items: [passkey] })],
      [RENAME]: () => change.promise,
      [SIGN_IN_OPTIONS]: json(requestOptions),
      [SIGN_IN]: json(me),
    });
    const app = renderApp("/settings/security");
    await rename();
    void app.queryClient.invalidateQueries({ queryKey: ["/v1/admin/auth/passkeys"] });
    await userEvent.click(await screen.findByRole("button", { name: messages.signIn.submit }));
    await screen.findByRole("heading", { name: passkey.label });

    change.resolve(unauthenticated());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(app.location()).toBe("/settings/security");
    expect(screen.getByRole("heading", { name: messages.security.title })).toBeTruthy();
  });

  it("leaves nothing cached for the next admin", async () => {
    fakeApi({ [SIGN_IN_OPTIONS]: json(requestOptions), [SIGN_IN]: json(me) });
    const app = renderApp("/sign-in");
    app.queryClient.setQueryData(["previous admin"], "private");
    await userEvent.click(await screen.findByRole("button", { name: messages.signIn.submit }));
    await screen.findByRole("heading", { name: messages.home.title });
    expect(app.queryClient.getQueryData(["previous admin"])).toBeUndefined();
  });

  it("shows the admin who signed in last", async () => {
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
