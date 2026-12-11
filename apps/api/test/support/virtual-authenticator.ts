// A software WebAuthn authenticator for tests: it creates real ES256 key pairs and signs real
// assertions, so the API verifies them exactly as it verifies a phone (no verification is skipped
// or mocked). It follows WebAuthn Level 3, §6.1 (authenticator data) and §6.5 (attestation "none").
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import type {
  PasskeyAuthenticationResponse,
  PasskeyCreationOptions,
  PasskeyRegistrationResponse,
  PasskeyRequestOptions,
} from "@knopagift/contracts";
import { isoCBOR } from "@simplewebauthn/server/helpers";

const FLAG_USER_PRESENT = 0x01;
const FLAG_USER_VERIFIED = 0x04;
const FLAG_BACKUP_ELIGIBLE = 0x08;
const FLAG_BACKED_UP = 0x10;
const FLAG_ATTESTED_CREDENTIAL = 0x40;
/** COSE: key type EC2, algorithm ES256, curve P-256. */
const COSE_EC2 = 2;
const COSE_ES256 = -7;
const COSE_P256 = 1;

export interface StoredCredential {
  id: string;
  rpId: string;
  /** The WebAuthn user handle, base64url. */
  userHandle: string;
  privateKey: KeyObject;
  counter: number;
}

export interface AuthenticatorOptions {
  /** The origin the browser reports (the admin app). */
  origin: string;
  /**
   * `zero`: a synced passkey that never counts (iCloud, Google). `increment`: a hardware key whose
   * counter grows with every signature.
   */
  counter?: "zero" | "increment";
  /** Synced to a cloud keychain. */
  backedUp?: boolean;
}

export interface CeremonyOverrides {
  origin?: string;
  /** The challenge to answer instead of the one in the options (a replay or a cross-ceremony try). */
  challenge?: string;
  userVerified?: boolean;
}

function base64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function sha256(data: Uint8Array | string): Buffer {
  return createHash("sha256").update(data).digest();
}

function uint32(value: number): Buffer {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value);
  return buffer;
}

export class VirtualAuthenticator {
  readonly credentials: StoredCredential[] = [];

  constructor(private readonly options: AuthenticatorOptions) {}

  /** `navigator.credentials.create()`: a new discoverable credential. */
  register(
    options: PasskeyCreationOptions,
    overrides: CeremonyOverrides & {
      credProps?: { rk: boolean };
      /** Reuse this credential id (base64url), e.g. one that is already enrolled. */
      credentialId?: string;
    } = {},
  ): PasskeyRegistrationResponse {
    const rpId = options.rp.id ?? new URL(this.options.origin).hostname;
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = publicKey.export({ format: "jwk" });
    const coseKey = isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, COSE_EC2],
        [3, COSE_ES256],
        [-1, COSE_P256],
        [-2, new Uint8Array(Buffer.from(jwk.x ?? "", "base64url"))],
        [-3, new Uint8Array(Buffer.from(jwk.y ?? "", "base64url"))],
      ]),
    );
    const credentialId = overrides.credentialId
      ? Buffer.from(overrides.credentialId, "base64url")
      : randomBytes(16);
    const credential: StoredCredential = {
      id: base64Url(credentialId),
      rpId,
      userHandle: options.user.id,
      privateKey,
      counter: 0,
    };

    const authData = Buffer.concat([
      sha256(rpId),
      Buffer.from([this.flags(overrides) | FLAG_ATTESTED_CREDENTIAL]),
      uint32(this.nextCounter(credential)),
      Buffer.alloc(16), // AAGUID: zeros, as with attestation "none"
      Buffer.from([credentialId.length >> 8, credentialId.length & 0xff]),
      credentialId,
      Buffer.from(coseKey),
    ]);
    const attestationObject = isoCBOR.encode(
      new Map<string, string | Uint8Array | Map<string, never>>([
        ["fmt", "none"],
        ["attStmt", new Map<string, never>()],
        ["authData", new Uint8Array(authData)],
      ]),
    );
    this.credentials.push(credential);

    return {
      id: credential.id,
      rawId: credential.id,
      type: "public-key",
      response: {
        clientDataJSON: this.clientData("webauthn.create", options.challenge, overrides),
        attestationObject: base64Url(attestationObject),
        transports: ["internal", "hybrid"],
      },
      authenticatorAttachment: "platform",
      clientExtensionResults: overrides.credProps ? { credProps: overrides.credProps } : {},
    };
  }

  /** `navigator.credentials.get()`: an assertion with a stored credential. */
  authenticate(
    options: PasskeyRequestOptions,
    overrides: CeremonyOverrides & {
      credential?: StoredCredential;
      /** Sign with this counter instead of the next one (a cloned authenticator). */
      counter?: number;
      /** Omit the user handle, or return another one. */
      userHandle?: string | null;
    } = {},
  ): PasskeyAuthenticationResponse {
    const allowed = options.allowCredentials?.map((descriptor) => descriptor.id) ?? [];
    const credential =
      overrides.credential ??
      this.credentials.find((stored) => allowed.length === 0 || allowed.includes(stored.id));
    if (!credential) throw new Error("No credential for these options");

    const counter = overrides.counter ?? this.nextCounter(credential);
    const authData = Buffer.concat([
      sha256(options.rpId ?? credential.rpId),
      Buffer.from([this.flags(overrides)]),
      uint32(counter),
    ]);
    const clientDataJSON = this.clientData("webauthn.get", options.challenge, overrides);
    const signature = sign(
      "sha256",
      Buffer.concat([authData, sha256(Buffer.from(clientDataJSON, "base64url"))]),
      credential.privateKey,
    );
    const userHandle =
      overrides.userHandle === undefined ? credential.userHandle : overrides.userHandle;

    return {
      id: credential.id,
      rawId: credential.id,
      type: "public-key",
      response: {
        clientDataJSON,
        authenticatorData: base64Url(authData),
        signature: base64Url(signature),
        ...(userHandle === null ? {} : { userHandle }),
      },
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
    };
  }

  private flags(overrides: CeremonyOverrides): number {
    let flags = FLAG_USER_PRESENT | FLAG_BACKUP_ELIGIBLE;
    if (overrides.userVerified !== false) flags |= FLAG_USER_VERIFIED;
    if (this.options.backedUp !== false) flags |= FLAG_BACKED_UP;
    return flags;
  }

  private nextCounter(credential: StoredCredential): number {
    if (this.options.counter === "increment") credential.counter += 1;
    return credential.counter;
  }

  private clientData(type: string, challenge: string, overrides: CeremonyOverrides): string {
    return Buffer.from(
      JSON.stringify({
        type,
        challenge: overrides.challenge ?? challenge,
        origin: overrides.origin ?? this.options.origin,
        crossOrigin: false,
      }),
    ).toString("base64url");
  }
}
