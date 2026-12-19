// Admin authentication (ADR-0006, #50): passkey-only sign-in, server-side sessions in the
// `__Host-kg_admin` cookie. Endpoints live under /v1/admin/auth.
//
// The WebAuthn shapes below are the JSON forms of the browser API (WebAuthn Level 3, `toJSON()`),
// as `@simplewebauthn/browser` produces and consumes them. Sizes are capped so a request can never
// carry an arbitrarily large credential; the server verifies the content.
import { z } from "zod";

/** Base64url without padding, as WebAuthn JSON encodes binary values. */
function base64Url(maxLength: number) {
  return z
    .string()
    .max(maxLength)
    .regex(/^[A-Za-z0-9_-]*$/, "Expected a base64url string");
}

/** Why a challenge was issued; a challenge verifies only the ceremony it was issued for. */
export const ADMIN_CHALLENGE_PURPOSES = ["registration", "authentication", "step_up"] as const;

export type AdminChallengePurpose = (typeof ADMIN_CHALLENGE_PURPOSES)[number];

/** How a browser can reach an authenticator. */
export const AUTHENTICATOR_TRANSPORTS = [
  "ble",
  "cable",
  "hybrid",
  "internal",
  "nfc",
  "smart-card",
  "usb",
] as const;

export const AuthenticatorTransportSchema = z.enum(AUTHENTICATOR_TRANSPORTS);

export type AuthenticatorTransport = z.infer<typeof AuthenticatorTransportSchema>;

// ---------------------------------------------------------------------------------------------
// Admins and passkeys

/** An admin's e-mail: trimmed and lower-case, so it is unique however it was typed. */
export const AdminEmailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

export const AdminDisplayNameSchema = z.string().trim().min(1).max(100);

/** A passkey's name in the admin settings, chosen in the admin app, e.g. "Телефон". */
export const PasskeyLabelSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  // No control characters, line or paragraph separators, or bidirectional overrides: the label is
  // quoted in the security e-mail, where a line break could append fake reassurance to it.
  .regex(/^[^\p{Cc}\u2028\u2029\u202A-\u202E\u2066-\u2069]+$/u);

export const AdminSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string(),
});

export type Admin = z.infer<typeof AdminSchema>;

export const AdminSessionInfoSchema = z.object({
  /** When the session ends unless it is used; using it in its second half extends it. */
  expiresAt: z.iso.datetime(),
  /**
   * Until when sensitive actions (adding or removing a passkey) are allowed without another passkey
   * confirmation; null or past means "confirm first" (step-up).
   */
  stepUpValidUntil: z.iso.datetime().nullable(),
});

export type AdminSessionInfo = z.infer<typeof AdminSessionInfoSchema>;

/** `GET /v1/admin/auth/me`, and the answer to a successful sign-in or enrolment. */
export const AdminMeResponseSchema = z.object({
  admin: AdminSchema,
  session: AdminSessionInfoSchema,
});

export type AdminMeResponse = z.infer<typeof AdminMeResponseSchema>;

export const AdminPasskeySchema = z.object({
  id: z.uuid(),
  label: z.string(),
  /** Synced to a cloud keychain (iCloud Keychain, Google Password Manager). */
  backedUp: z.boolean(),
  transports: z.array(AuthenticatorTransportSchema),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime().nullable(),
});

export type AdminPasskey = z.infer<typeof AdminPasskeySchema>;

export const AdminPasskeyListResponseSchema = z.object({
  items: z.array(AdminPasskeySchema),
});

export type AdminPasskeyListResponse = z.infer<typeof AdminPasskeyListResponseSchema>;

export const RenameAdminPasskeyRequestSchema = z.object({
  label: PasskeyLabelSchema,
});

export type RenameAdminPasskeyRequest = z.infer<typeof RenameAdminPasskeyRequestSchema>;

export const AdminStepUpResponseSchema = z.object({
  stepUpValidUntil: z.iso.datetime(),
});

export type AdminStepUpResponse = z.infer<typeof AdminStepUpResponseSchema>;

// ---------------------------------------------------------------------------------------------
// WebAuthn options (server → browser)

const CredentialDescriptorSchema = z.object({
  id: base64Url(1366),
  type: z.literal("public-key"),
  transports: z.array(AuthenticatorTransportSchema).optional(),
});

/** Passed to `navigator.credentials.create()` (`startRegistration` in @simplewebauthn/browser). */
export const PasskeyCreationOptionsSchema = z.object({
  rp: z.object({ id: z.string().optional(), name: z.string() }),
  user: z.object({ id: base64Url(88), name: z.string(), displayName: z.string() }),
  challenge: base64Url(128),
  pubKeyCredParams: z.array(z.object({ type: z.literal("public-key"), alg: z.number().int() })),
  timeout: z.number().int().optional(),
  excludeCredentials: z.array(CredentialDescriptorSchema).optional(),
  authenticatorSelection: z
    .object({
      authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
      requireResidentKey: z.boolean().optional(),
      residentKey: z.enum(["discouraged", "preferred", "required"]).optional(),
      userVerification: z.enum(["discouraged", "preferred", "required"]).optional(),
    })
    .optional(),
  hints: z.array(z.enum(["hybrid", "security-key", "client-device"])).optional(),
  attestation: z.enum(["none", "indirect", "direct", "enterprise"]).optional(),
  attestationFormats: z.array(z.string()).optional(),
  extensions: z.looseObject({}).optional(),
});

export type PasskeyCreationOptions = z.infer<typeof PasskeyCreationOptionsSchema>;

/** Passed to `navigator.credentials.get()` (`startAuthentication` in @simplewebauthn/browser). */
export const PasskeyRequestOptionsSchema = z.object({
  challenge: base64Url(128),
  timeout: z.number().int().optional(),
  rpId: z.string().optional(),
  allowCredentials: z.array(CredentialDescriptorSchema).optional(),
  userVerification: z.enum(["discouraged", "preferred", "required"]).optional(),
  hints: z.array(z.enum(["hybrid", "security-key", "client-device"])).optional(),
  extensions: z.looseObject({}).optional(),
});

export type PasskeyRequestOptions = z.infer<typeof PasskeyRequestOptionsSchema>;

// ---------------------------------------------------------------------------------------------
// WebAuthn responses (browser → server)

/** What the browser returns from `navigator.credentials.create()`, as JSON. */
export const PasskeyRegistrationResponseSchema = z.object({
  id: base64Url(1366),
  rawId: base64Url(1366),
  type: z.literal("public-key"),
  response: z.object({
    clientDataJSON: base64Url(4096),
    attestationObject: base64Url(32768),
    authenticatorData: base64Url(16384).optional(),
    // Any strings: browsers add new transports before specifications list them.
    transports: z.array(z.string().max(32)).max(10).optional(),
    publicKeyAlgorithm: z.number().int().optional(),
    publicKey: base64Url(4096).optional(),
  }),
  authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
  clientExtensionResults: z.looseObject({}),
});

export type PasskeyRegistrationResponse = z.infer<typeof PasskeyRegistrationResponseSchema>;

/** What the browser returns from `navigator.credentials.get()`, as JSON. */
export const PasskeyAuthenticationResponseSchema = z.object({
  id: base64Url(1366),
  rawId: base64Url(1366),
  type: z.literal("public-key"),
  response: z.object({
    clientDataJSON: base64Url(4096),
    authenticatorData: base64Url(16384),
    // Post-quantum signatures are long: ML-DSA-44, which the server prefers, takes 3227 characters
    // and ML-DSA-87, the longest of the family, 6170.
    signature: base64Url(8192),
    userHandle: base64Url(88).optional(),
  }),
  authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
  clientExtensionResults: z.looseObject({}),
});

export type PasskeyAuthenticationResponse = z.infer<typeof PasskeyAuthenticationResponseSchema>;

// ---------------------------------------------------------------------------------------------
// Requests

/** The token from an enrolment link (`/enrol#token=…`), issued by the CLI. */
export const EnrolmentTokenSchema = z.string().min(1).max(256);

/** `POST /v1/admin/auth/enrolment/options`. */
export const AdminEnrolmentOptionsRequestSchema = z.object({
  token: EnrolmentTokenSchema,
});

export type AdminEnrolmentOptionsRequest = z.infer<typeof AdminEnrolmentOptionsRequestSchema>;

/** `POST /v1/admin/auth/enrolment/verify`: enrols the passkey and signs the admin in. */
export const AdminEnrolmentVerifyRequestSchema = z.object({
  token: EnrolmentTokenSchema,
  credential: PasskeyRegistrationResponseSchema,
  /**
   * Required: the admin app proposes a name in Ukrainian (for example from the device), so the
   * server never invents user-facing text.
   */
  label: PasskeyLabelSchema,
});

export type AdminEnrolmentVerifyRequest = z.infer<typeof AdminEnrolmentVerifyRequestSchema>;

/** `POST /v1/admin/auth/passkeys/registration/verify`: another passkey for the signed-in admin. */
export const AdminPasskeyRegistrationVerifyRequestSchema = z.object({
  credential: PasskeyRegistrationResponseSchema,
  /** Required, like at enrolment. */
  label: PasskeyLabelSchema,
});

export type AdminPasskeyRegistrationVerifyRequest = z.infer<
  typeof AdminPasskeyRegistrationVerifyRequestSchema
>;

/** `POST /v1/admin/auth/sign-in/verify` and `POST /v1/admin/auth/step-up/verify`. */
export const AdminPasskeyAssertionRequestSchema = z.object({
  credential: PasskeyAuthenticationResponseSchema,
});

export type AdminPasskeyAssertionRequest = z.infer<typeof AdminPasskeyAssertionRequestSchema>;

// ---------------------------------------------------------------------------------------------
// A new device with an e-mail code (ADR-0006, notes #51)

/** The 6-digit code from the e-mail; the admin app removes spaces before sending it. */
export const DeviceCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/);

/** The ticket a correct code is exchanged for: `<id>.<secret>`, valid 10 minutes. */
export const DeviceTicketSchema = z.string().min(1).max(256);

/**
 * `POST /v1/admin/auth/device-code`: e-mails a code when the address belongs to an admin. The
 * answer is the same either way.
 */
export const AdminDeviceCodeRequestSchema = z.object({
  email: AdminEmailSchema,
});

export type AdminDeviceCodeRequest = z.infer<typeof AdminDeviceCodeRequestSchema>;

/** `POST /v1/admin/auth/device-code/verify`. */
export const AdminDeviceCodeVerifyRequestSchema = z.object({
  email: AdminEmailSchema,
  code: DeviceCodeSchema,
});

export type AdminDeviceCodeVerifyRequest = z.infer<typeof AdminDeviceCodeVerifyRequestSchema>;

/** A correct code: registration options for the new passkey and the ticket that finishes it. */
export const AdminDeviceCodeVerifyResponseSchema = z.object({
  ticket: DeviceTicketSchema,
  ticketExpiresAt: z.iso.datetime(),
  options: PasskeyCreationOptionsSchema,
});

export type AdminDeviceCodeVerifyResponse = z.infer<typeof AdminDeviceCodeVerifyResponseSchema>;

/**
 * `POST /v1/admin/auth/device-code/options`: new registration options for a ticket, e.g. after the
 * passkey prompt was cancelled. The ticket's expiry does not move.
 */
export const AdminDeviceCodeOptionsRequestSchema = z.object({
  ticket: DeviceTicketSchema,
});

export type AdminDeviceCodeOptionsRequest = z.infer<typeof AdminDeviceCodeOptionsRequestSchema>;

/** `POST /v1/admin/auth/device-code/enrol`: saves the passkey and only then signs the admin in. */
export const AdminDeviceEnrolRequestSchema = z.object({
  ticket: DeviceTicketSchema,
  credential: PasskeyRegistrationResponseSchema,
  /** Required, like at enrolment with a link. */
  label: PasskeyLabelSchema,
});

export type AdminDeviceEnrolRequest = z.infer<typeof AdminDeviceEnrolRequestSchema>;
