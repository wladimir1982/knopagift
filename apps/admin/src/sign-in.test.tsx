import { WebAuthnError } from "@simplewebauthn/browser";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOSTILE } from "./auth/redirect.test-data";
import { messages } from "./i18n/messages";
import {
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

const webauthn = vi.hoisted(() => ({ supported: true, startAuthentication: vi.fn() }));
vi.mock("@simplewebauthn/browser", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  browserSupportsWebAuthn: () => webauthn.supported,
  startAuthentication: webauthn.startAuthentication,
}));

beforeEach(() => {
  webauthn.supported = true;
  webauthn.startAuthentication.mockReset().mockResolvedValue(assertion);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const submit = () => screen.findByRole("button", { name: messages.signIn.submit });

describe("sign-in", () => {
  it("signs in with a passkey, without asking for an e-mail", async () => {
    const api = fakeApi({ [SIGN_IN_OPTIONS]: json(requestOptions), [SIGN_IN]: json(me) });
    const app = renderApp("/sign-in");

    expect(await submit()).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    await userEvent.click(await submit());

    expect(await screen.findByRole("heading", { name: messages.home.title })).toBeTruthy();
    expect(app.location()).toBe("/");
    expect(webauthn.startAuthentication).toHaveBeenCalledWith({ optionsJSON: requestOptions });
    expect(api.to(SIGN_IN)[0]?.body).toEqual({ credential: assertion });
  });

  it.each(HOSTILE)("lands on the home page for the hostile redirect %j", async (redirect) => {
    fakeApi({ [SIGN_IN_OPTIONS]: json(requestOptions), [SIGN_IN]: json(me) });
    const app = renderApp(`/sign-in?redirect=${encodeURIComponent(redirect)}`);

    // The page itself never sees the value, so it cannot pass it on either.
    const link = await screen.findByRole("link", { name: messages.signIn.newDevice });
    expect(link.getAttribute("href")).toBe("/new-device");

    await userEvent.click(await submit());
    expect(await screen.findByRole("heading", { name: messages.home.title })).toBeTruthy();
    expect(app.location()).toBe("/");
  });

  it("passes the wanted page on to the new device flow", async () => {
    fakeApi({});
    renderApp("/sign-in?redirect=%2Fsettings%2Fsecurity");
    const link = await screen.findByRole("link", { name: messages.signIn.newDevice });
    expect(link.getAttribute("href")).toBe("/new-device?redirect=%2Fsettings%2Fsecurity");
  });

  it("explains a cancelled prompt, focuses the message and lets the admin try again", async () => {
    const cause = Object.assign(new Error("denied"), { name: "NotAllowedError" });
    webauthn.startAuthentication.mockRejectedValueOnce(
      new WebAuthnError({
        message: "denied",
        code: "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY",
        cause,
      }),
    );
    fakeApi({ [SIGN_IN_OPTIONS]: json(requestOptions), [SIGN_IN]: json(me) });
    renderApp("/sign-in");

    await userEvent.click(await submit());
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(messages.errors.passkey.cancelled);
    expect(document.activeElement).toBe(alert);

    await userEvent.click(await submit());
    expect(await screen.findByRole("heading", { name: messages.home.title })).toBeTruthy();
  });

  it("stays on the page when the API refuses the passkey, although that is a 401", async () => {
    fakeApi({
      [SIGN_IN_OPTIONS]: json(requestOptions),
      [SIGN_IN]: () => problem(401, "sign_in_failed"),
    });
    const app = renderApp("/sign-in?redirect=%2Fsettings%2Fsecurity");

    await userEvent.click(await submit());
    expect((await screen.findByRole("alert")).textContent).toBe(messages.errors.api.sign_in_failed);
    expect(app.location()).toBe("/sign-in?redirect=%2Fsettings%2Fsecurity");
  });

  it("starts one ceremony however often the button is pressed, and says what to do", async () => {
    let finish: (value: typeof assertion) => void = () => {};
    webauthn.startAuthentication.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    fakeApi({ [SIGN_IN_OPTIONS]: json(requestOptions), [SIGN_IN]: json(me) });
    renderApp("/sign-in");

    const button = await submit();
    await userEvent.click(button);
    expect((await screen.findByRole("status")).textContent).toBe(messages.passkeyPrompt.waiting);
    await userEvent.click(button);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    await waitFor(() => expect(webauthn.startAuthentication).toHaveBeenCalledTimes(1));
    finish(assertion);
    expect(await screen.findByRole("heading", { name: messages.home.title })).toBeTruthy();
  });

  it.each(["/sign-in", "/new-device", "/enrol#token=abc"])(
    "explains an unsupported browser instead of offering a button (%s)",
    async (path) => {
      webauthn.supported = false;
      fakeApi({});
      renderApp(path);
      expect((await screen.findByRole("alert")).textContent).toBe(
        messages.passkeyPrompt.unsupported,
      );
      expect(screen.queryByRole("button")).toBeNull();
    },
  );
});
