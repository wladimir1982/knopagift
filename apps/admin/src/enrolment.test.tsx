import { WebAuthnError } from "@simplewebauthn/browser";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messages } from "./i18n/messages";
import {
  PASSKEYS,
  attestation,
  creationOptions,
  fakeApi,
  json,
  me,
  problem,
  renderApp,
} from "./testing/harness";

const webauthn = vi.hoisted(() => ({ startRegistration: vi.fn() }));
vi.mock("@simplewebauthn/browser", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  browserSupportsWebAuthn: () => true,
  startRegistration: webauthn.startRegistration,
}));

const ENROL_OPTIONS = "POST /v1/admin/auth/enrolment/options";
const ENROL = "POST /v1/admin/auth/enrolment/verify";
const CODE = "POST /v1/admin/auth/device-code";
const VERIFY_CODE = "POST /v1/admin/auth/device-code/verify";
const CODE_OPTIONS = "POST /v1/admin/auth/device-code/options";
const CODE_ENROL = "POST /v1/admin/auth/device-code/enrol";

const accepted = () => new Response(null, { status: 202 });
const verified = {
  ticket: "ticket-id.secret",
  ticketExpiresAt: "2026-12-19T10:10:00.000Z",
  options: creationOptions,
};

function cancelled() {
  const cause = Object.assign(new Error("denied"), { name: "NotAllowedError" });
  return new WebAuthnError({
    message: "denied",
    code: "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY",
    cause,
  });
}

const button = (name: string) => screen.findByRole("button", { name });
const heading = (name: string) => screen.findByRole("heading", { name });
const label = () => screen.findByLabelText<HTMLInputElement>(messages.passkeyForm.label);

beforeEach(() => {
  webauthn.startRegistration.mockReset().mockResolvedValue(attestation);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("enrolment link", () => {
  it("creates a passkey, signs in and removes the token from the address", async () => {
    const api = fakeApi({ [ENROL_OPTIONS]: json(creationOptions), [ENROL]: json(me) });
    const app = renderApp("/enrol#token=id.secret");

    await heading(messages.enrol.title);
    await waitFor(() => expect(app.location()).toBe("/enrol"));

    await userEvent.clear(await label());
    await userEvent.type(await label(), "  Телефон  ");
    await userEvent.click(await button(messages.passkeyForm.submit));

    await heading(messages.home.title);
    expect(api.to(ENROL_OPTIONS)[0]?.body).toEqual({ token: "id.secret" });
    expect(api.to(ENROL)[0]?.body).toEqual({
      token: "id.secret",
      credential: attestation,
      label: "Телефон",
    });
  });

  it("explains a used or expired link", async () => {
    fakeApi({ [ENROL_OPTIONS]: () => problem(400, "enrolment_failed") });
    renderApp("/enrol#token=id.secret");
    await userEvent.click(await button(messages.passkeyForm.submit));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(messages.enrol.failed);
    expect(document.activeElement).toBe(alert);
    expect(webauthn.startRegistration).not.toHaveBeenCalled();
  });

  it.each(["/enrol", "/enrol#token=", "/enrol?token=id.secret"])(
    "asks to open the link again when it has no token in the fragment (%s)",
    async (path) => {
      fakeApi({});
      renderApp(path);
      expect((await screen.findByRole("alert")).textContent).toBe(messages.enrol.missingToken);
      expect(screen.queryByRole("button")).toBeNull();
    },
  );

  it("refuses an empty name at the field, before any request", async () => {
    const api = fakeApi({});
    renderApp("/enrol#token=id.secret");
    await userEvent.clear(await label());
    await userEvent.click(await button(messages.passkeyForm.submit));

    expect((await screen.findByRole("alert")).textContent).toBe(messages.passkeyForm.labelInvalid);
    const input = await label();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(input);
    expect(api.calls).toHaveLength(0);
  });

  it("points to sign-in when the device already has a passkey", async () => {
    webauthn.startRegistration.mockRejectedValue(
      new WebAuthnError({
        message: "registered",
        code: "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED",
        cause: new Error("InvalidStateError"),
      }),
    );
    fakeApi({ [ENROL_OPTIONS]: json(creationOptions) });
    renderApp("/enrol#token=id.secret");
    await userEvent.click(await button(messages.passkeyForm.submit));

    expect((await screen.findByRole("alert")).textContent).toBe(
      messages.errors.passkey.alreadyRegistered,
    );
    expect(screen.getByRole("link", { name: messages.enrol.goToSignIn })).toBeTruthy();
  });
});

describe("new device", () => {
  async function enterEmail(email = "admin@example.test") {
    await userEvent.type(await screen.findByLabelText(messages.newDevice.email), email);
    await userEvent.click(await button(messages.newDevice.sendCode));
  }

  async function enterCode(code: string) {
    await userEvent.type(await screen.findByLabelText(messages.newDevice.code), code);
    await userEvent.click(await button(messages.newDevice.submitCode));
  }

  it("goes from e-mail to code to passkey and returns to the wanted page", async () => {
    const api = fakeApi({
      [CODE]: accepted,
      [VERIFY_CODE]: json(verified),
      [CODE_ENROL]: json(me),
      [PASSKEYS]: json({ items: [] }),
    });
    const app = renderApp("/new-device?redirect=%2Fsettings%2Fsecurity");

    await enterEmail(" Admin@Example.test ");
    const codeHeading = await heading(messages.newDevice.codeTitle);
    expect(document.activeElement).toBe(codeHeading);
    expect(screen.getByText(/admin@example\.test/)).toBeTruthy();

    await enterCode("123 456");
    await heading(messages.newDevice.passkeyTitle);
    await userEvent.click(await button(messages.passkeyForm.submit));
    await heading(messages.security.title);

    expect(app.location()).toBe("/settings/security");
    expect(api.to(CODE)[0]?.body).toEqual({ email: "admin@example.test" });
    expect(api.to(VERIFY_CODE)[0]?.body).toEqual({ email: "admin@example.test", code: "123456" });
    expect(api.to(CODE_ENROL)[0]?.body).toMatchObject({
      ticket: verified.ticket,
      credential: attestation,
    });
  });

  it("refuses a wrong e-mail address and a code that is not 6 digits before any request", async () => {
    const api = fakeApi({ [CODE]: accepted });
    renderApp("/new-device");

    await enterEmail("admin");
    expect((await screen.findByRole("alert")).textContent).toBe(messages.newDevice.emailInvalid);
    expect(api.calls).toHaveLength(0);

    await enterEmail("@example.test");
    await heading(messages.newDevice.codeTitle);
    await enterCode("12345");
    expect((await screen.findByRole("alert")).textContent).toBe(messages.newDevice.codeInvalid);
    expect(api.calls).toHaveLength(1);
  });

  it("explains a refused code at the field and accepts the next one", async () => {
    fakeApi({
      [CODE]: accepted,
      [VERIFY_CODE]: [() => problem(400, "device_code_failed"), json(verified)],
    });
    renderApp("/new-device");
    await enterEmail();
    await enterCode("111111");

    expect((await screen.findByRole("alert")).textContent).toBe(messages.newDevice.codeFailed);
    const input = screen.getByLabelText(messages.newDevice.code);
    expect(document.activeElement).toBe(input);

    await userEvent.clear(input);
    await enterCode("222222");
    expect(await heading(messages.newDevice.passkeyTitle)).toBeTruthy();
  });

  it("explains too many attempts", async () => {
    fakeApi({ [CODE]: accepted, [VERIFY_CODE]: () => problem(429, "rate_limited") });
    renderApp("/new-device");
    await enterEmail();
    await enterCode("111111");
    expect((await screen.findByRole("alert")).textContent).toBe(messages.errors.api.rate_limited);
  });

  it("sends a new code to the same address and says so", async () => {
    const api = fakeApi({ [CODE]: accepted });
    renderApp("/new-device");
    await enterEmail();
    await userEvent.click(await button(messages.newDevice.resend));

    expect(await screen.findByText(messages.newDevice.resent)).toBeTruthy();
    expect(api.to(CODE).map((call) => call.body)).toEqual([
      { email: "admin@example.test" },
      { email: "admin@example.test" },
    ]);
  });

  it("does not ask for a new code while one is being checked", async () => {
    let answer: (response: Response) => void = () => {};
    const api = fakeApi({
      [CODE]: accepted,
      [VERIFY_CODE]: () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    });
    renderApp("/new-device");
    await enterEmail();
    await enterCode("123456");
    await userEvent.click(await button(messages.newDevice.resend));
    answer(Response.json(verified));

    await heading(messages.newDevice.passkeyTitle);
    expect(api.to(CODE)).toHaveLength(1);
  });

  it("needs no new code after a cancelled prompt: the ticket gets new options", async () => {
    const freshOptions = { ...creationOptions, challenge: "fresh-challenge" };
    webauthn.startRegistration.mockRejectedValueOnce(cancelled());
    const api = fakeApi({
      [CODE]: accepted,
      [VERIFY_CODE]: json(verified),
      [CODE_OPTIONS]: json(freshOptions),
      [CODE_ENROL]: json(me),
    });
    renderApp("/new-device");
    await enterEmail();
    await enterCode("123456");

    await userEvent.click(await button(messages.passkeyForm.submit));
    expect((await screen.findByRole("alert")).textContent).toBe(messages.errors.passkey.cancelled);
    expect(api.to(CODE_OPTIONS)).toHaveLength(0);

    await userEvent.click(await button(messages.passkeyForm.submit));
    await heading(messages.home.title);
    expect(api.to(CODE_OPTIONS).map((call) => call.body)).toEqual([{ ticket: verified.ticket }]);
    expect(webauthn.startRegistration).toHaveBeenLastCalledWith({ optionsJSON: freshOptions });
  });

  it("replaces options that became too old before the first prompt", async () => {
    const freshOptions = { ...creationOptions, challenge: "fresh-challenge" };
    fakeApi({
      [CODE]: accepted,
      [VERIFY_CODE]: json(verified),
      [CODE_OPTIONS]: json(freshOptions),
      [CODE_ENROL]: json(me),
    });
    renderApp("/new-device");
    await enterEmail();
    await enterCode("123456");
    await heading(messages.newDevice.passkeyTitle);

    const later = Date.now() + 4 * 60_000;
    vi.spyOn(Date, "now").mockImplementation(() => later);
    await userEvent.click(await button(messages.passkeyForm.submit));
    await heading(messages.home.title);
    expect(webauthn.startRegistration).toHaveBeenCalledTimes(1);
    expect(webauthn.startRegistration).toHaveBeenCalledWith({ optionsJSON: freshOptions });
  });

  it("offers to start again when the ticket is no longer valid", async () => {
    fakeApi({
      [CODE]: accepted,
      [VERIFY_CODE]: json(verified),
      [CODE_ENROL]: () => problem(400, "enrolment_failed"),
    });
    renderApp("/new-device");
    await enterEmail();
    await enterCode("123456");
    await userEvent.click(await button(messages.passkeyForm.submit));

    expect((await screen.findByRole("alert")).textContent).toBe(messages.newDevice.passkeyFailed);
    await userEvent.click(await button(messages.newDevice.restart));
    expect(await heading(messages.newDevice.emailTitle)).toBeTruthy();
  });
});
