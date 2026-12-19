import { WebAuthnError } from "@simplewebauthn/browser";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { format, formatDateTime } from "./i18n/format";
import { messages } from "./i18n/messages";
import {
  ME,
  PASSKEYS,
  STEP_UP,
  STEP_UP_OPTIONS,
  assertion,
  attestation,
  creationOptions,
  fakeApi,
  json,
  me,
  noContent,
  problem,
  renderApp,
  requestOptions,
} from "./testing/harness";

const webauthn = vi.hoisted(() => ({ startAuthentication: vi.fn(), startRegistration: vi.fn() }));
vi.mock("@simplewebauthn/browser", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  browserSupportsWebAuthn: () => true,
  ...webauthn,
}));

const text = messages.security;
const phone = {
  id: "0198c5a0-0000-7000-8000-00000000000a",
  label: "Телефон",
  backedUp: true,
  transports: ["internal"],
  createdAt: "2026-12-11T10:00:00.000Z",
  lastUsedAt: "2026-12-18T09:30:00.000Z",
};
const laptop = {
  ...phone,
  id: "0198c5a0-0000-7000-8000-00000000000b",
  label: "Комп'ютер",
  lastUsedAt: null,
};

const REMOVE = `DELETE /v1/admin/auth/passkeys/${phone.id}`;
const RENAME = `PATCH /v1/admin/auth/passkeys/${phone.id}`;
const ADD_OPTIONS = "POST /v1/admin/auth/passkeys/registration/options";
const ADD = "POST /v1/admin/auth/passkeys/registration/verify";
const SIGN_OUT = "POST /v1/admin/auth/sign-out";
const SIGN_OUT_EVERYWHERE = "POST /v1/admin/auth/sign-out-everywhere";

const both = { [ME]: json(me), [PASSKEYS]: json({ items: [phone, laptop] }) };
const stepUpRequired = () => problem(403, "step_up_required");
const stepUp = {
  [STEP_UP_OPTIONS]: json(requestOptions),
  [STEP_UP]: json({ stepUpValidUntil: "2026-12-19T10:10:00.000Z" }),
};

const button = (name: string) => screen.findByRole("button", { name });
const removeButton = () => button(format(text.removeLabel, { label: phone.label }));

beforeEach(() => {
  webauthn.startAuthentication.mockReset().mockResolvedValue(assertion);
  webauthn.startRegistration.mockReset().mockResolvedValue(attestation);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("passkey list", () => {
  it("shows the label, when a passkey was created and when it was last used", async () => {
    fakeApi(both);
    renderApp("/settings/security");

    const items = await screen.findAllByRole("listitem");
    expect(items).toHaveLength(2);
    const [first, second] = items.map((item) => within(item));
    expect(first?.getByRole("heading", { name: phone.label })).toBeTruthy();
    expect(first?.getByText(formatDateTime(phone.createdAt))).toBeTruthy();
    expect(first?.getByText(formatDateTime(phone.lastUsedAt))).toBeTruthy();
    expect(second?.getByText(text.neverUsed)).toBeTruthy();
    expect(screen.getByText(/admin@example\.test/)).toBeTruthy();
  });

  it("offers no removal of the only passkey and says why", async () => {
    fakeApi({ [ME]: json(me), [PASSKEYS]: json({ items: [phone] }) });
    renderApp("/settings/security");
    expect(await screen.findByText(text.lastPasskey)).toBeTruthy();
    expect(screen.queryByText(text.remove)).toBeNull();
  });

  it("renames a passkey", async () => {
    const renamed = { ...phone, label: "Старий телефон" };
    const api = fakeApi({
      [ME]: json(me),
      [PASSKEYS]: [json({ items: [phone, laptop] }), json({ items: [renamed, laptop] })],
      [RENAME]: json(renamed),
    });
    renderApp("/settings/security");

    await userEvent.click(await button(format(text.renameLabel, { label: phone.label })));
    const input = await screen.findByLabelText(messages.passkeyForm.label);
    expect(document.activeElement).toBe(input);
    await userEvent.clear(input);
    await userEvent.type(input, "Старий телефон{Enter}");

    expect(await screen.findByText(format(text.renamed, { label: renamed.label }))).toBeTruthy();
    expect(screen.getByRole("heading", { name: renamed.label })).toBeTruthy();
    expect(api.to(RENAME)[0]?.body).toEqual({ label: renamed.label });
  });
});

describe("removing a passkey", () => {
  it("asks first, confirms with a passkey when the API wants it, then offers to sign out everywhere", async () => {
    const api = fakeApi({
      [ME]: json(me),
      [PASSKEYS]: [json({ items: [phone, laptop] }), json({ items: [laptop] })],
      [REMOVE]: [stepUpRequired, noContent],
      ...stepUp,
      [SIGN_OUT_EVERYWHERE]: noContent,
    });
    const app = renderApp("/settings/security");

    await userEvent.click(await removeButton());
    expect(api.to(REMOVE)).toHaveLength(0);
    await userEvent.click(await button(text.removeConfirm));

    const title = await screen.findByRole("heading", {
      name: format(text.removedTitle, { label: phone.label }),
    });
    expect(document.activeElement).toBe(title);
    expect(screen.getByText(text.removedOffer)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: phone.label })).toBeNull();
    expect(api.to(REMOVE)).toHaveLength(2);
    expect(api.to(STEP_UP)[0]?.body).toEqual({ credential: assertion });

    const [offered] = await screen.findAllByRole("button", { name: text.signOutEverywhere });
    if (offered) await userEvent.click(offered);
    expect(await screen.findByRole("heading", { name: messages.signIn.title })).toBeTruthy();
    expect(api.to(SIGN_OUT_EVERYWHERE)).toHaveLength(1);
    // Signed out on purpose: the next sign-in starts at the home page.
    expect(app.location()).toBe("/sign-in");
  });

  it("does not ask for a passkey again when the last confirmation is recent", async () => {
    const api = fakeApi({ ...both, [REMOVE]: noContent });
    renderApp("/settings/security");
    await userEvent.click(await removeButton());
    await userEvent.click(await button(text.removeConfirm));
    await screen.findByText(text.removedOffer);
    expect(webauthn.startAuthentication).not.toHaveBeenCalled();
    expect(api.to(REMOVE)).toHaveLength(1);
  });

  it("cannot be cancelled once the request is on its way", async () => {
    let answer: (response: Response) => void = () => {};
    fakeApi({
      [ME]: json(me),
      [PASSKEYS]: [json({ items: [phone, laptop] }), json({ items: [laptop] })],
      [REMOVE]: () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    });
    renderApp("/settings/security");
    await userEvent.click(await removeButton());
    await userEvent.click(await button(text.removeConfirm));

    const cancel = await button(messages.common.cancel);
    expect(cancel.getAttribute("aria-disabled")).toBe("true");
    await userEvent.click(cancel);
    // Opening another form would close this one just the same.
    await userEvent.click(await button(text.add));
    await userEvent.click(await button(format(text.renameLabel, { label: laptop.label })));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText(text.removing)).toBeTruthy();
    answer(noContent());
    expect(await screen.findByText(text.removedOffer)).toBeTruthy();
  });

  it("keeps the passkey when the confirmation is cancelled", async () => {
    const cause = Object.assign(new Error("denied"), { name: "NotAllowedError" });
    webauthn.startAuthentication.mockRejectedValue(
      new WebAuthnError({ message: "", code: "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY", cause }),
    );
    const api = fakeApi({ ...both, [REMOVE]: stepUpRequired, ...stepUp });
    renderApp("/settings/security");
    await userEvent.click(await removeButton());
    await userEvent.click(await button(text.removeConfirm));

    expect((await screen.findByRole("alert")).textContent).toBe(messages.errors.passkey.cancelled);
    expect(api.to(REMOVE)).toHaveLength(1);
    await userEvent.click(await button(messages.common.cancel));
    expect(await removeButton()).toBeTruthy();
  });
});

describe("adding a passkey", () => {
  it("confirms with an existing passkey first, then creates and lists the new one", async () => {
    const added = { ...laptop, id: "0198c5a0-0000-7000-8000-00000000000c", label: "Запасний" };
    const api = fakeApi({
      [ME]: json(me),
      [PASSKEYS]: [json({ items: [phone] }), json({ items: [phone, added] })],
      [ADD_OPTIONS]: [stepUpRequired, json(creationOptions)],
      [ADD]: () => Response.json(added, { status: 201 }),
      ...stepUp,
    });
    renderApp("/settings/security");

    await userEvent.click(await button(text.add));
    const input = await screen.findByLabelText(messages.passkeyForm.label);
    await userEvent.clear(input);
    await userEvent.type(input, added.label);
    await userEvent.click(await button(messages.passkeyForm.submit));

    expect(await screen.findByText(format(text.added, { label: added.label }))).toBeTruthy();
    expect(screen.getByRole("heading", { name: added.label })).toBeTruthy();
    expect(webauthn.startAuthentication).toHaveBeenCalledTimes(1);
    expect(webauthn.startRegistration).toHaveBeenCalledWith({ optionsJSON: creationOptions });
    expect(api.to(ADD)[0]?.body).toEqual({ credential: attestation, label: added.label });
  });

  it("keeps the created passkey when the confirmation expires before it is saved", async () => {
    const added = { ...laptop, id: "0198c5a0-0000-7000-8000-00000000000c", label: "Запасний" };
    const api = fakeApi({
      ...both,
      [ADD_OPTIONS]: json(creationOptions),
      [ADD]: [stepUpRequired, () => Response.json(added, { status: 201 })],
      ...stepUp,
    });
    renderApp("/settings/security");
    await userEvent.click(await button(text.add));
    await userEvent.click(await button(messages.passkeyForm.submit));

    expect(await screen.findByText(format(text.added, { label: added.label }))).toBeTruthy();
    expect(webauthn.startRegistration).toHaveBeenCalledTimes(1);
    expect(api.to(ADD)).toHaveLength(2);
  });

  it("creates nothing when the confirmation is refused", async () => {
    const api = fakeApi({
      ...both,
      [ADD_OPTIONS]: stepUpRequired,
      [STEP_UP_OPTIONS]: json(requestOptions),
      [STEP_UP]: () => problem(403, "step_up_failed"),
    });
    renderApp("/settings/security");
    await userEvent.click(await button(text.add));
    await userEvent.click(await button(messages.passkeyForm.submit));

    expect((await screen.findByRole("alert")).textContent).toBe(messages.errors.api.step_up_failed);
    expect(webauthn.startRegistration).not.toHaveBeenCalled();
    expect(api.to(ADD)).toHaveLength(0);
  });
});

describe("signing out", () => {
  it("ends this session and opens sign-in", async () => {
    const api = fakeApi({ ...both, [SIGN_OUT]: noContent });
    const app = renderApp("/settings/security");
    await userEvent.click(await button(text.signOut));
    expect(await screen.findByRole("heading", { name: messages.signIn.title })).toBeTruthy();
    expect(app.location()).toBe("/sign-in");
    expect(api.to(SIGN_OUT)).toHaveLength(1);
    expect(app.queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  it("says so when there is no connection, and stays signed in", async () => {
    fakeApi(both);
    const app = renderApp("/settings/security");
    await userEvent.click(await button(text.signOut));
    expect((await screen.findByRole("alert")).textContent).toBe(messages.errors.network);
    expect(app.location()).toBe("/settings/security");
  });

  it("shows the error of the latest attempt only", async () => {
    fakeApi({ ...both, [SIGN_OUT_EVERYWHERE]: () => problem(500, "internal_error") });
    renderApp("/settings/security");
    await userEvent.click(await button(text.signOut));
    await screen.findByText(messages.errors.network);
    await userEvent.click(await button(text.signOutEverywhere));
    const alert = await screen.findByText(messages.errors.api.internal_error);
    expect(document.activeElement).toBe(alert);
    expect(screen.queryByText(messages.errors.network)).toBeNull();
  });
});
