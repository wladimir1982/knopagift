// Admin sign-in with passkeys (ADR-0006): enrolment with a one-time link or an e-mail code,
// sign-in, step-up, and passkey management. WebAuthn itself is verified by SimpleWebAuthn; this
// file decides which challenge, which passkey and which admin a response may prove.
//
// Every ceremony failure is answered with one generic error per flow; the reason goes to the log
// (never a token, a secret or a challenge).
import {
  AUTHENTICATOR_TRANSPORTS,
  type AdminDeviceCodeVerifyResponse,
  type AdminMeResponse,
  type AdminPasskey,
  type AuthenticatorTransport,
  type ErrorCode,
  type PasskeyAuthenticationResponse,
  type PasskeyCreationOptions,
  type PasskeyRegistrationResponse,
  type PasskeyRequestOptions,
} from "@knopagift/contracts";
import { HttpStatus, Inject, Injectable, Logger } from "@nestjs/common";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { decodeClientDataJSON } from "@simplewebauthn/server/helpers";
import { and, asc, eq, lt } from "drizzle-orm";
import { BackgroundTasks } from "../background/background-tasks";
import { DATABASE, type Database } from "../db/database.tokens";
import { adminPasskeys, admins } from "../db/schema";
import { ProblemException } from "../http/problem";
import { ADMIN_AUTH_OPTIONS, RP_NAME, type AdminAuthOptions } from "./admin-auth.options";
import { AdminMailer } from "./admin-mailer";
import { assertRecentStepUp, type AdminSession } from "./admin-session";
import { AdminSessionsService, type NewSession } from "./admin-sessions.service";
import {
  attemptDeviceCode,
  checkDeviceTicket,
  countTicketOptions,
  deleteDeviceCodes,
  deviceCodeMatches,
  deviceCodeProblem,
  deviceCodesLockedUntil,
  DeviceCodesLockedError,
  generateDeviceCode,
  hashDeviceCode,
  issueDeviceCode,
  recordWrongGuess,
  redeemDeviceCode,
  useDeviceTicket,
} from "./device-codes";
import {
  checkEnrolmentToken,
  findAdminByEmail,
  useEnrolmentToken,
  type AdminRecord,
} from "./enrolment";
import { CHALLENGE_LIFETIME_MS, stepUpValidUntil } from "./session-policy";
import { summarizeUserAgent } from "./user-agent";
import {
  consumeChallenge,
  deleteDeviceCodeChallenges,
  storeChallenge,
  type Executor,
} from "./webauthn-challenges";

/** Who is asking: for the security log and the session list. */
export interface RequestContext {
  ip: string;
  /** The raw User-Agent header; only a short summary of it is stored. */
  userAgent: string | undefined;
  /** The session cookie the browser already had: replaced on sign-in, never reused. */
  existingSessionToken: string | undefined;
}

export interface SignedIn extends NewSession {
  me: AdminMeResponse;
}

type PasskeyRow = typeof adminPasskeys.$inferSelect;

interface VerifiedRegistration {
  credentialId: string;
  publicKey: Uint8Array;
  counter: number;
  transports: AuthenticatorTransport[];
  backedUp: boolean;
}

/** A ceremony that must fail; `reason` goes to the log only. */
class CeremonyFailure extends Error {
  constructor(
    /** A fixed code of ours, e.g. `challenge_invalid`. */
    readonly reason: string,
    /** Free text that may contain client-controlled data; logged JSON-encoded. */
    readonly detail?: string,
  ) {
    super(reason);
  }
}

function fail(reason: string, detail?: string): never {
  throw new CeremonyFailure(reason, detail);
}

/** The WebAuthn user handle of an admin: the 16 bytes of its UUID, never the e-mail. */
function userHandleOf(adminId: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(Buffer.from(adminId.replaceAll("-", ""), "hex"));
}

function encodedUserHandleOf(adminId: string): string {
  return Buffer.from(userHandleOf(adminId)).toString("base64url");
}

function knownTransports(values: readonly string[] | undefined): AuthenticatorTransport[] {
  const known = new Set<string>(AUTHENTICATOR_TRANSPORTS);
  return [...new Set(values ?? [])].filter((value): value is AuthenticatorTransport =>
    known.has(value),
  );
}

/** The challenge a response answers, from its clientDataJSON (verified again by SimpleWebAuthn). */
function challengeOf(clientDataJSON: string): string {
  try {
    const { challenge } = decodeClientDataJSON(clientDataJSON);
    if (typeof challenge === "string" && challenge !== "") return challenge;
  } catch {
    // Reported below.
  }
  return fail("client_data_malformed");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

@Injectable()
export class AdminAuthService {
  private readonly logger = new Logger("AdminAuth");

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ADMIN_AUTH_OPTIONS) private readonly options: AdminAuthOptions,
    private readonly sessions: AdminSessionsService,
    private readonly mailer: AdminMailer,
    private readonly tasks: BackgroundTasks,
  ) {}

  // -------------------------------------------------------------------------------------------
  // Enrolment with a one-time link (no session)

  async enrolmentOptions(
    token: string,
    context: RequestContext,
    now: Date,
  ): Promise<PasskeyCreationOptions> {
    return this.ceremony(
      "enrolment",
      "enrolment_failed",
      HttpStatus.BAD_REQUEST,
      context,
      async () => {
        const check = await checkEnrolmentToken(this.db, token, now);
        if (!check.ok) fail(`token_${check.problem}`);
        const { admin } = check.token;
        const options = await this.creationOptions(admin);
        await storeChallenge(
          this.db,
          options.challenge,
          { purpose: "registration", adminId: admin.id, enrolmentTokenId: check.token.id },
          now,
        );
        return options;
      },
    );
  }

  /** Enrols the passkey, uses the token up and signs the admin in. */
  async enrol(
    input: { token: string; credential: PasskeyRegistrationResponse; label: string },
    context: RequestContext,
    now: Date,
  ): Promise<SignedIn> {
    return this.ceremony(
      "enrolment",
      "enrolment_failed",
      HttpStatus.BAD_REQUEST,
      context,
      async () => {
        const check = await checkEnrolmentToken(this.db, input.token, now);
        if (!check.ok) fail(`token_${check.problem}`);
        const { admin } = check.token;
        const stored = await consumeChallenge(
          this.db,
          challengeOf(input.credential.response.clientDataJSON),
          { purpose: "registration", adminId: admin.id, enrolmentTokenId: check.token.id },
          now,
        );
        if (!stored) fail("challenge_invalid");
        const verified = await this.verifyRegistration(input.credential, stored.challenge);

        const { passkey, signedIn } = await this.db.transaction(async (tx) => {
          const locked = await checkEnrolmentToken(tx, input.token, now, { forUpdate: true });
          if (!locked.ok) fail(`token_${locked.problem}`);
          if (!(await useEnrolmentToken(tx, locked.token.id, now))) fail("token_used");
          const passkey = await this.insertPasskey(tx, admin.id, verified, input.label);
          if (context.existingSessionToken) {
            await this.sessions.revokeToken(tx, context.existingSessionToken);
          }
          const signedIn = await this.sessions.create(tx, admin.id, this.userAgentOf(context), now);
          return { passkey, signedIn };
        });

        this.logger.log(
          `passkey added by enrolment link admin=${admin.id} passkey=${passkey.id} ip=${context.ip}`,
        );
        this.logger.log(`sign-in succeeded by enrolment admin=${admin.id} ip=${context.ip}`);
        this.notifyPasskeyAdded(admin, passkey, context, now);
        return { ...signedIn, me: this.meOf(admin, signedIn.session) };
      },
    );
  }

  // -------------------------------------------------------------------------------------------
  // A new device with an e-mail code (no session; ADR-0006, notes #51)

  /**
   * Starts sending a code and returns at once. Everything, the admin lookup included, happens in
   * the background, so neither the answer nor its timing reveals whether the address is an admin's.
   */
  requestDeviceCode(email: string, context: RequestContext, now: Date): void {
    this.tasks.run("device code request", () => this.sendDeviceCode(email, context, now));
  }

  /**
   * A correct code is used up and exchanged for a ticket and registration options. It never signs
   * the admin in: that needs the new passkey (enrolWithDeviceCode).
   */
  async verifyDeviceCode(
    input: { email: string; code: string },
    context: RequestContext,
    now: Date,
  ): Promise<AdminDeviceCodeVerifyResponse> {
    return this.ceremony(
      "device code",
      "device_code_failed",
      HttpStatus.BAD_REQUEST,
      context,
      async () => {
        // Counted before the comparison, atomically: at most 5 comparisons, however many arrive.
        // Keyed by e-mail: an unknown address runs the same two statements as a known one.
        const attempt = await attemptDeviceCode(this.db, input.email, now);
        if (!attempt) {
          const { problem, adminId } = await deviceCodeProblem(this.db, input.email, now);
          fail(`code_${problem}`, adminId ? `admin=${adminId}` : undefined);
        }
        const { admin } = attempt;
        if (!deviceCodeMatches(this.options.codeSecret, admin.id, input.code, attempt.codeHash)) {
          // Every wrong guess counts towards a lockout, whatever later happens to this code. In
          // the background: the extra work would otherwise make this answer slower for real admins
          // only, which tells an admin's address from an unknown one.
          this.tasks.run("device code wrong guess", () =>
            this.recordWrongGuess(admin, context, now),
          );
          // The same follow-up query as a refused attempt, its result unused: a wrong guess for a
          // real admin then costs the same round trips as one for an unknown address.
          await deviceCodeProblem(this.db, input.email, now);
          fail("code_wrong", `admin=${admin.id} attempt=${attempt.attempts}`);
        }

        const options = await this.creationOptions(admin);
        // Used up and bound to its challenge together: the code is never burned without a ticket.
        const ticket = await this.db.transaction(async (tx) => {
          const ticket = await redeemDeviceCode(tx, attempt.id, now);
          if (!ticket) fail("code_used", `admin=${admin.id}`);
          await storeChallenge(
            tx,
            options.challenge,
            { purpose: "registration", adminId: admin.id, deviceCodeId: attempt.id },
            now,
          );
          return ticket;
        });
        this.logger.log(`device code used admin=${admin.id} ip=${context.ip}`);
        this.mailer.notifyDeviceCodeUsed(admin, { at: now, userAgent: this.userAgentOf(context) });
        return {
          ticket: ticket.ticket,
          ticketExpiresAt: ticket.expiresAt.toISOString(),
          options,
        };
      },
    );
  }

  /**
   * New registration options for a ticket, e.g. after the passkey prompt was cancelled: at most 5
   * per ticket, each replacing the previous challenge. The ticket's expiry does not move, and only
   * a successful enrolment uses it up.
   */
  async deviceCodeOptions(
    ticket: string,
    context: RequestContext,
    now: Date,
  ): Promise<PasskeyCreationOptions> {
    return this.ceremony(
      "device enrolment",
      "enrolment_failed",
      HttpStatus.BAD_REQUEST,
      context,
      async () => {
        const check = await checkDeviceTicket(this.db, ticket, now);
        if (!check.ok) fail(`ticket_${check.problem}`);
        const { admin, id: deviceCodeId } = check.ticket;
        const options = await this.creationOptions(admin);
        await this.db.transaction(async (tx) => {
          if (!(await countTicketOptions(tx, deviceCodeId))) {
            // Five options already, or the row is gone (enrolled, or replaced by a new code).
            fail("ticket_options_refused", `admin=${admin.id}`);
          }
          await deleteDeviceCodeChallenges(tx, deviceCodeId);
          await storeChallenge(
            tx,
            options.challenge,
            { purpose: "registration", adminId: admin.id, deviceCodeId },
            now,
          );
        });
        return options;
      },
    );
  }

  /** Saves the passkey, uses the ticket up and only then signs the admin in. */
  async enrolWithDeviceCode(
    input: { ticket: string; credential: PasskeyRegistrationResponse; label: string },
    context: RequestContext,
    now: Date,
  ): Promise<SignedIn> {
    return this.ceremony(
      "device enrolment",
      "enrolment_failed",
      HttpStatus.BAD_REQUEST,
      context,
      async () => {
        const check = await checkDeviceTicket(this.db, input.ticket, now);
        if (!check.ok) fail(`ticket_${check.problem}`);
        const { admin } = check.ticket;
        const stored = await consumeChallenge(
          this.db,
          challengeOf(input.credential.response.clientDataJSON),
          { purpose: "registration", adminId: admin.id, deviceCodeId: check.ticket.id },
          now,
        );
        if (!stored) fail("challenge_invalid");
        const verified = await this.verifyRegistration(input.credential, stored.challenge);

        const { passkey, signedIn } = await this.db.transaction(async (tx) => {
          const locked = await checkDeviceTicket(tx, input.ticket, now, { forUpdate: true });
          if (!locked.ok) fail(`ticket_${locked.problem}`);
          if (!(await useDeviceTicket(tx, locked.ticket.id))) fail("ticket_used");
          const passkey = await this.insertPasskey(tx, admin.id, verified, input.label);
          if (context.existingSessionToken) {
            await this.sessions.revokeToken(tx, context.existingSessionToken);
          }
          const signedIn = await this.sessions.create(tx, admin.id, this.userAgentOf(context), now);
          return { passkey, signedIn };
        });

        this.logger.log(
          `passkey added by device code admin=${admin.id} passkey=${passkey.id} ip=${context.ip}`,
        );
        this.logger.log(`sign-in succeeded by device code admin=${admin.id} ip=${context.ip}`);
        this.notifyPasskeyAdded(admin, passkey, context, now);
        return { ...signedIn, me: this.meOf(admin, signedIn.session) };
      },
    );
  }

  // -------------------------------------------------------------------------------------------
  // Sign-in (no session; discoverable passkeys, so no e-mail is asked)

  async signInOptions(now: Date): Promise<PasskeyRequestOptions> {
    const options = await generateAuthenticationOptions({
      rpID: this.options.rpId,
      userVerification: "required",
      timeout: CHALLENGE_LIFETIME_MS,
    });
    await storeChallenge(this.db, options.challenge, { purpose: "authentication" }, now);
    return options as PasskeyRequestOptions;
  }

  async signIn(
    credential: PasskeyAuthenticationResponse,
    context: RequestContext,
    now: Date,
  ): Promise<SignedIn> {
    return this.ceremony(
      "sign-in",
      "sign_in_failed",
      HttpStatus.UNAUTHORIZED,
      context,
      async () => {
        const stored = await consumeChallenge(
          this.db,
          challengeOf(credential.response.clientDataJSON),
          { purpose: "authentication" },
          now,
        );
        if (!stored) fail("challenge_invalid");
        const passkey = await this.findPasskey(credential.id);
        if (!passkey) fail("unknown_credential");
        // A discoverable credential always returns the user handle it was created with.
        if (credential.response.userHandle !== encodedUserHandleOf(passkey.adminId)) {
          fail("user_handle_mismatch", `passkey=${passkey.id}`);
        }
        const newCounter = await this.verifyAssertion(credential, stored.challenge, passkey);

        const signedIn = await this.db.transaction(async (tx) => {
          await this.recordPasskeyUse(tx, passkey, newCounter, now);
          if (context.existingSessionToken) {
            await this.sessions.revokeToken(tx, context.existingSessionToken);
          }
          return this.sessions.create(tx, passkey.adminId, this.userAgentOf(context), now);
        });

        this.logger.log(
          `sign-in succeeded admin=${passkey.adminId} passkey=${passkey.id} ip=${context.ip}`,
        );
        return {
          ...signedIn,
          me: this.meOf(await this.adminOf(passkey.adminId), signedIn.session),
        };
      },
    );
  }

  // -------------------------------------------------------------------------------------------
  // Step-up: a fresh passkey confirmation inside a session

  async stepUpOptions(session: AdminSession, now: Date): Promise<PasskeyRequestOptions> {
    const passkeys = await this.passkeysOf(session.adminId);
    const options = await generateAuthenticationOptions({
      rpID: this.options.rpId,
      userVerification: "required",
      timeout: CHALLENGE_LIFETIME_MS,
      allowCredentials: passkeys.map((passkey) => ({
        id: passkey.credentialId,
        transports: passkey.transports,
      })),
    });
    await storeChallenge(
      this.db,
      options.challenge,
      { purpose: "step_up", adminId: session.adminId, sessionId: session.id },
      now,
    );
    return options as PasskeyRequestOptions;
  }

  /** Records the confirmation on the session; returns until when it allows sensitive actions. */
  async stepUp(
    session: AdminSession,
    credential: PasskeyAuthenticationResponse,
    context: RequestContext,
    now: Date,
  ): Promise<Date> {
    return this.ceremony("step-up", "step_up_failed", HttpStatus.FORBIDDEN, context, async () => {
      const stored = await consumeChallenge(
        this.db,
        challengeOf(credential.response.clientDataJSON),
        { purpose: "step_up", adminId: session.adminId, sessionId: session.id },
        now,
      );
      if (!stored) fail("challenge_invalid");
      const passkey = await this.findPasskey(credential.id);
      if (passkey?.adminId !== session.adminId) fail("credential_not_of_admin");
      const { userHandle } = credential.response;
      if (userHandle !== undefined && userHandle !== encodedUserHandleOf(session.adminId)) {
        fail("user_handle_mismatch", `passkey=${passkey.id}`);
      }
      const newCounter = await this.verifyAssertion(credential, stored.challenge, passkey);
      await this.db.transaction(async (tx) => {
        await this.recordPasskeyUse(tx, passkey, newCounter, now);
      });
      await this.sessions.recordStepUp(session.id, now);
      this.logger.log(
        `step-up succeeded admin=${session.adminId} passkey=${passkey.id} ip=${context.ip}`,
      );
      return stepUpValidUntil(now) ?? now;
    });
  }

  // -------------------------------------------------------------------------------------------
  // Another passkey for the signed-in admin (needs a step-up)

  async registrationOptions(session: AdminSession, now: Date): Promise<PasskeyCreationOptions> {
    assertRecentStepUp(session, now);
    const options = await this.creationOptions(await this.adminOf(session.adminId));
    await storeChallenge(
      this.db,
      options.challenge,
      { purpose: "registration", adminId: session.adminId, sessionId: session.id },
      now,
    );
    return options;
  }

  async registerPasskey(
    session: AdminSession,
    input: { credential: PasskeyRegistrationResponse; label: string },
    context: RequestContext,
    now: Date,
  ): Promise<AdminPasskey> {
    assertRecentStepUp(session, now);
    return this.ceremony(
      "passkey registration",
      "passkey_registration_failed",
      HttpStatus.BAD_REQUEST,
      context,
      async () => {
        const stored = await consumeChallenge(
          this.db,
          challengeOf(input.credential.response.clientDataJSON),
          { purpose: "registration", adminId: session.adminId, sessionId: session.id },
          now,
        );
        if (!stored) fail("challenge_invalid");
        const verified = await this.verifyRegistration(input.credential, stored.challenge);
        // Before the insert: once the passkey is saved, a missing admin must not turn into a 401.
        const admin = await this.adminOf(session.adminId);
        const passkey = await this.insertPasskey(this.db, session.adminId, verified, input.label);
        this.logger.log(
          `passkey added admin=${session.adminId} passkey=${passkey.id} ip=${context.ip}`,
        );
        this.notifyPasskeyAdded(admin, passkey, context, now);
        return this.toPasskey(passkey);
      },
    );
  }

  // -------------------------------------------------------------------------------------------
  // Passkey management

  async listPasskeys(adminId: string): Promise<AdminPasskey[]> {
    return (await this.passkeysOf(adminId)).map((passkey) => this.toPasskey(passkey));
  }

  async renamePasskey(adminId: string, passkeyId: string, label: string): Promise<AdminPasskey> {
    const [row] = await this.db
      .update(adminPasskeys)
      .set({ label })
      .where(and(eq(adminPasskeys.id, passkeyId), eq(adminPasskeys.adminId, adminId)))
      .returning();
    if (!row) throw new ProblemException(HttpStatus.NOT_FOUND, "passkey_not_found");
    return this.toPasskey(row);
  }

  /** Removes a passkey (needs a step-up); the last one never goes. */
  async removePasskey(
    session: AdminSession,
    passkeyId: string,
    context: RequestContext,
    now: Date,
  ): Promise<void> {
    assertRecentStepUp(session, now);
    await this.db.transaction(async (tx) => {
      // Lock the admin, so two concurrent removals cannot each see "one more left". NO KEY UPDATE,
      // not UPDATE: it does not block the KEY SHARE lock a concurrent sign-in takes when it inserts a
      // session (foreign key), which would deadlock with deleting the passkey that signs in.
      await tx
        .select({ id: admins.id })
        .from(admins)
        .where(eq(admins.id, session.adminId))
        .for("no key update");
      const passkeys = await tx
        .select({ id: adminPasskeys.id })
        .from(adminPasskeys)
        .where(eq(adminPasskeys.adminId, session.adminId));
      if (!passkeys.some((passkey) => passkey.id === passkeyId)) {
        throw new ProblemException(HttpStatus.NOT_FOUND, "passkey_not_found");
      }
      if (passkeys.length <= 1) {
        throw new ProblemException(HttpStatus.CONFLICT, "last_passkey");
      }
      await tx.delete(adminPasskeys).where(eq(adminPasskeys.id, passkeyId));
    });
    this.logger.log(
      `passkey removed admin=${session.adminId} passkey=${passkeyId} ip=${context.ip}`,
    );
  }

  // -------------------------------------------------------------------------------------------
  // Session

  async me(session: AdminSession): Promise<AdminMeResponse> {
    return this.meOf(await this.adminOf(session.adminId), session);
  }

  async signOut(session: AdminSession): Promise<void> {
    await this.sessions.revoke(session.id);
  }

  async signOutEverywhere(session: AdminSession, context: RequestContext): Promise<void> {
    const count = await this.sessions.revokeAll(session.adminId);
    // The remedy the "code used" e-mail recommends: a code or ticket still live dies with them.
    await deleteDeviceCodes(this.db, session.adminId);
    this.logger.log(
      `signed out everywhere admin=${session.adminId} sessions=${count} ip=${context.ip}`,
    );
  }

  // -------------------------------------------------------------------------------------------
  // Helpers

  /** Looks the admin up, stores a new code and e-mails it; runs in the background. */
  private async sendDeviceCode(email: string, context: RequestContext, now: Date): Promise<void> {
    const admin = await findAdminByEmail(this.db, email);
    if (!admin) {
      // The address is not logged: it is personal data, and anyone can type one.
      this.logger.warn(`device code requested for an unknown e-mail ip=${context.ip}`);
      return;
    }
    // Blocked after too many wrong guesses: nothing is sent, and the answer was 202 all the same.
    // A cheap first check that spends no mail slot; issueDeviceCode() checks again under a lock.
    const lockedUntil = await deviceCodesLockedUntil(this.db, admin.id, now);
    if (lockedUntil) {
      this.logger.warn(`device code not sent reason=locked admin=${admin.id} ip=${context.ip}`);
      return;
    }
    // A limited request changes nothing: the code the admin already has stays valid. A send that
    // fails after the new code is stored does replace it, though no e-mail arrives: logged below.
    const slot = this.mailer.reserveCodeMail(admin, now);
    if (!slot) return;
    const code = generateDeviceCode();
    try {
      await issueDeviceCode(
        this.db,
        admin.id,
        hashDeviceCode(this.options.codeSecret, admin.id, code),
        now,
      );
    } catch (error) {
      slot();
      if (error instanceof DeviceCodesLockedError) {
        this.logger.warn(`device code not sent reason=locked admin=${admin.id} ip=${context.ip}`);
        return;
      }
      throw error;
    }
    await this.mailer.sendDeviceCode(admin, code, slot);
    this.logger.log(`device code sent admin=${admin.id} ip=${context.ip}`);
  }

  /** A wrong guess: counts towards a lockout, and warns once when one starts. */
  private async recordWrongGuess(
    admin: AdminRecord,
    context: RequestContext,
    now: Date,
  ): Promise<void> {
    const lockedUntil = await recordWrongGuess(this.db, admin.id, now);
    if (!lockedUntil) return;
    this.logger.warn(
      `device codes locked admin=${admin.id} until=${lockedUntil.toISOString()} ip=${context.ip}`,
    );
    this.mailer.notifyDeviceCodesLocked(admin, lockedUntil);
  }

  private notifyPasskeyAdded(
    admin: AdminRecord,
    passkey: PasskeyRow,
    context: RequestContext,
    now: Date,
  ): void {
    this.mailer.notifyPasskeyAdded(admin, {
      at: now,
      label: passkey.label,
      userAgent: this.userAgentOf(context),
    });
  }

  /**
   * Runs a ceremony; a CeremonyFailure or a WebAuthn verification error becomes the flow's one
   * generic error, and its reason is logged. Anything else (the database) stays a server error.
   */
  private async ceremony<T>(
    event: string,
    code: ErrorCode,
    status: HttpStatus,
    context: RequestContext,
    run: () => Promise<T>,
  ): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof CeremonyFailure) {
        const detail = error.detail === undefined ? "" : ` detail=${JSON.stringify(error.detail)}`;
        // The detail is JSON-encoded: it can quote clientDataJSON, so it must not forge log lines.
        this.logger.warn(`${event} failed reason=${error.reason}${detail} ip=${context.ip}`);
        throw new ProblemException(status, code);
      }
      throw error;
    }
  }

  private async creationOptions(admin: AdminRecord): Promise<PasskeyCreationOptions> {
    const existing = await this.passkeysOf(admin.id);
    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: this.options.rpId,
      userName: admin.email,
      userDisplayName: admin.displayName,
      userID: userHandleOf(admin.id),
      attestationType: "none",
      timeout: CHALLENGE_LIFETIME_MS,
      // The same authenticator cannot be enrolled twice.
      excludeCredentials: existing.map((passkey) => ({
        id: passkey.credentialId,
        transports: passkey.transports,
      })),
      // Discoverable credentials are required: sign-in asks for no e-mail, so a credential the
      // authenticator cannot find by itself would be unusable. User verification is required too.
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      // Lets the browser report whether the credential really is discoverable.
      extensions: { credProps: true },
    });
    return options as PasskeyCreationOptions;
  }

  private async verifyRegistration(
    credential: PasskeyRegistrationResponse,
    expectedChallenge: string,
  ): Promise<VerifiedRegistration> {
    let result;
    try {
      result = await verifyRegistrationResponse({
        response: credential,
        expectedChallenge,
        expectedOrigin: this.options.origins,
        expectedRPID: this.options.rpId,
        requireUserVerification: true,
      });
    } catch (error) {
      return fail("registration_invalid", errorMessage(error));
    }
    if (!result.verified) fail("registration_not_verified");
    const credProps = credential.clientExtensionResults.credProps as { rk?: unknown } | undefined;
    if (credProps?.rk === false) fail("credential_not_discoverable");

    const { credential: created, credentialBackedUp } = result.registrationInfo;
    return {
      credentialId: created.id,
      publicKey: created.publicKey,
      counter: created.counter,
      transports: knownTransports(credential.response.transports),
      backedUp: credentialBackedUp,
    };
  }

  /** Verifies an assertion against a stored passkey; returns the authenticator's new counter. */
  private async verifyAssertion(
    credential: PasskeyAuthenticationResponse,
    expectedChallenge: string,
    passkey: PasskeyRow,
  ): Promise<number> {
    let result;
    try {
      result = await verifyAuthenticationResponse({
        response: credential,
        expectedChallenge,
        expectedOrigin: this.options.origins,
        expectedRPID: this.options.rpId,
        credential: {
          id: passkey.credentialId,
          publicKey: new Uint8Array(passkey.publicKey),
          counter: passkey.counter,
          transports: passkey.transports,
        },
        requireUserVerification: true,
      });
    } catch (error) {
      // Includes a non-zero counter that did not increase: a cloned authenticator.
      return fail("assertion_invalid", `passkey=${passkey.id}: ${errorMessage(error)}`);
    }
    if (!result.verified) fail("assertion_not_verified", `passkey=${passkey.id}`);
    return result.authenticationInfo.newCounter;
  }

  /**
   * Stores the new counter, conditionally: 0 stays 0 (synced passkeys never count), anything else
   * must be larger than what is stored. A concurrent use with the same counter therefore fails.
   */
  private async recordPasskeyUse(
    executor: Executor,
    passkey: PasskeyRow,
    newCounter: number,
    now: Date,
  ): Promise<void> {
    const counterCondition =
      newCounter === 0 ? eq(adminPasskeys.counter, 0) : lt(adminPasskeys.counter, newCounter);
    const rows = await executor
      .update(adminPasskeys)
      .set({ counter: newCounter, lastUsedAt: now })
      .where(and(eq(adminPasskeys.id, passkey.id), counterCondition))
      .returning({ id: adminPasskeys.id });
    if (rows.length !== 1) fail("counter_not_increasing", `passkey=${passkey.id}`);
  }

  private async insertPasskey(
    executor: Executor,
    adminId: string,
    verified: VerifiedRegistration,
    label: string,
  ): Promise<PasskeyRow> {
    const [row] = await executor
      .insert(adminPasskeys)
      .values({
        adminId,
        credentialId: verified.credentialId,
        publicKey: Buffer.from(verified.publicKey),
        counter: verified.counter,
        transports: verified.transports,
        backedUp: verified.backedUp,
        label,
      })
      .onConflictDoNothing({ target: adminPasskeys.credentialId })
      .returning();
    return row ?? fail("credential_already_enrolled");
  }

  private async findPasskey(credentialId: string): Promise<PasskeyRow | undefined> {
    const [row] = await this.db
      .select()
      .from(adminPasskeys)
      .where(eq(adminPasskeys.credentialId, credentialId));
    return row;
  }

  private async passkeysOf(adminId: string): Promise<PasskeyRow[]> {
    return this.db
      .select()
      .from(adminPasskeys)
      .where(eq(adminPasskeys.adminId, adminId))
      .orderBy(asc(adminPasskeys.createdAt), asc(adminPasskeys.id));
  }

  private async adminOf(adminId: string): Promise<AdminRecord> {
    const [row] = await this.db
      .select({ id: admins.id, email: admins.email, displayName: admins.displayName })
      .from(admins)
      .where(eq(admins.id, adminId));
    // The session row cascades with the admin, so this only happens in a race with a deletion.
    if (!row) throw new ProblemException(HttpStatus.UNAUTHORIZED, "unauthenticated");
    return row;
  }

  private userAgentOf(context: RequestContext): string | null {
    return summarizeUserAgent(context.userAgent);
  }

  private meOf(admin: AdminRecord, session: AdminSession): AdminMeResponse {
    return {
      admin: { id: admin.id, email: admin.email, displayName: admin.displayName },
      session: {
        expiresAt: session.expiresAt.toISOString(),
        stepUpValidUntil: stepUpValidUntil(session.stepUpAt)?.toISOString() ?? null,
      },
    };
  }

  private toPasskey(row: PasskeyRow): AdminPasskey {
    return {
      id: row.id,
      label: row.label,
      backedUp: row.backedUp,
      transports: knownTransports(row.transports),
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    };
  }
}
