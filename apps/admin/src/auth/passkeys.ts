// The only module that talks to WebAuthn, through @simplewebauthn/browser (ADR-0006). It turns the
// browser's errors into a few reasons the screens can explain; tests replace the library here.
import type {
  PasskeyAuthenticationResponse,
  PasskeyCreationOptions,
  PasskeyRegistrationResponse,
  PasskeyRequestOptions,
} from "@knopagift/contracts";
import {
  WebAuthnError,
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
} from "@simplewebauthn/browser";

export type PasskeyErrorReason =
  /** No WebAuthn: an old browser, an in-app browser, or a page that is not on a secure origin. */
  | "unsupported"
  /** Dismissed or timed out; browsers deliberately do not say which. */
  | "cancelled"
  /** This device already holds one of the admin's passkeys. */
  | "alreadyRegistered"
  /** The device cannot store a passkey protected by a screen lock. */
  | "deviceNotSuitable"
  | "failed";

export class PasskeyError extends Error {
  constructor(
    readonly reason: PasskeyErrorReason,
    cause?: unknown,
  ) {
    super(`Passkey ceremony failed: ${reason}`, { cause });
    this.name = "PasskeyError";
  }
}

export function passkeysSupported(): boolean {
  return browserSupportsWebAuthn();
}

function reasonOf(error: unknown): PasskeyErrorReason {
  if (error instanceof WebAuthnError) {
    switch (error.code) {
      case "ERROR_CEREMONY_ABORTED":
        return "cancelled";
      case "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED":
        return "alreadyRegistered";
      case "ERROR_AUTHENTICATOR_MISSING_DISCOVERABLE_CREDENTIAL_SUPPORT":
      case "ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT":
      case "ERROR_AUTHENTICATOR_NO_SUPPORTED_PUBKEYCREDPARAMS_ALG":
        return "deviceNotSuitable";
    }
    if (error.cause instanceof Error && error.cause.name === "NotAllowedError") return "cancelled";
  }
  return "failed";
}

async function ceremony<T>(run: () => Promise<T>): Promise<T> {
  if (!passkeysSupported()) throw new PasskeyError("unsupported");
  try {
    return await run();
  } catch (error) {
    throw new PasskeyError(reasonOf(error), error);
  }
}

/** Asks the browser to create a passkey. */
export async function createPasskey(
  options: PasskeyCreationOptions,
): Promise<PasskeyRegistrationResponse> {
  const credential = await ceremony(() =>
    // The contract allows any attestation format name; the library lists the known ones.
    startRegistration({ optionsJSON: options as PublicKeyCredentialCreationOptionsJSON }),
  );
  return { ...credential, clientExtensionResults: { ...credential.clientExtensionResults } };
}

/** Asks the browser to confirm with an existing passkey. */
export async function confirmWithPasskey(
  options: PasskeyRequestOptions,
): Promise<PasskeyAuthenticationResponse> {
  const credential = await ceremony(() => startAuthentication({ optionsJSON: options }));
  return { ...credential, clientExtensionResults: { ...credential.clientExtensionResults } };
}
