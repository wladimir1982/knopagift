// A new admin device with an e-mail code (ADR-0006, notes #51) against a real PostgreSQL 18, with a
// software authenticator that signs real WebAuthn responses and a mail sender that records.
import type {
  AdminDeviceCodeVerifyResponse,
  AdminMeResponse,
  PasskeyCreationOptions,
} from "@knopagift/contracts";
import { Logger } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { Pool } from "pg";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  DeviceCodesLockedError,
  hashDeviceCode,
  issueDeviceCode,
  recordWrongGuess,
} from "../src/admin-auth/device-codes";
import { createAdmin } from "../src/admin-auth/enrolment";
import { parseAdminCommand, runAdminCommand } from "../src/cli/admin-cli";
import { BackgroundTasks } from "../src/background/background-tasks";
import { DEV_ADMIN_CODE_SECRET } from "../src/config";
import { createDatabase } from "../src/db/database";
import type { Database } from "../src/db/database.tokens";
import {
  adminDeviceCodeFailures,
  adminDeviceCodes,
  admins,
  adminPasskeys,
  adminSessions,
  adminWebauthnChallenges,
} from "../src/db/schema";
import {
  ADMIN_ORIGIN,
  AdminClient,
  enrolNewAdmin,
  fakeEmail,
  sessionCookieOf,
  setCookies,
  type EnrolledAdmin,
} from "./support/admin-auth-helpers";
import { RecordingMailSender, codeIn } from "./support/recording-mail-sender";
import {
  RELAXED_MAIL_LIMITS,
  RELAXED_RATE_LIMITS,
  createTestApp,
  server,
  type TestAppOptions,
} from "./support/test-app";
import { createTestDatabase, type TestDatabase } from "./support/test-database";
import { VirtualAuthenticator } from "./support/virtual-authenticator";

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1";

let database: TestDatabase;
let pool: Pool;
let db: Database;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  pool = new Pool({ connectionString: database.url });
  db = createDatabase(pool);
});

afterAll(async () => {
  await pool.end();
  await database.drop();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** An app with its own recording mail sender. */
class DeviceCodeApp {
  readonly mail = new RecordingMailSender();
  app!: NestExpressApplication;
  client!: AdminClient;

  constructor(private readonly options: TestAppOptions = {}) {}

  async start(): Promise<void> {
    this.app = await createTestApp(
      { NODE_ENV: "test", DATABASE_URL: database.url, ADMIN_ORIGIN },
      {
        adminAuthRateLimits: RELAXED_RATE_LIMITS,
        adminMailLimits: RELAXED_MAIL_LIMITS,
        ...this.options,
        mailSender: this.mail,
      },
    );
    this.client = new AdminClient(this.app);
  }

  /** Waits for the e-mails the requests so far started sending. */
  idle(): Promise<void> {
    return this.app.get(BackgroundTasks).idle();
  }

  post(path: string, body: object, userAgent = IPHONE_SAFARI) {
    return request(server(this.app))
      .post(`/v1/admin/auth${path}`)
      .set("Origin", ADMIN_ORIGIN)
      .set("User-Agent", userAgent)
      .send(body);
  }

  async requestCode(email: string): Promise<void> {
    await this.post("/device-code", { email }).expect(202);
    await this.idle();
  }

  /** Requests a code and returns the one the e-mail carries. */
  async newCode(email: string): Promise<string> {
    await this.requestCode(email);
    return codeIn(this.mail.to(email).at(-1));
  }

  verify(email: string, code: string) {
    return this.post("/device-code/verify", { email, code });
  }

  async ticketFor(email: string): Promise<AdminDeviceCodeVerifyResponse> {
    const response = await this.verify(email, await this.newCode(email)).expect(200);
    return response.body as AdminDeviceCodeVerifyResponse;
  }

  async close(): Promise<void> {
    await this.app.close();
  }
}

function codeOf(body: unknown): string | undefined {
  return (body as { code?: string }).code;
}

async function deviceCodeRow(adminId: string) {
  const [row] = await db
    .select()
    .from(adminDeviceCodes)
    .where(eq(adminDeviceCodes.adminId, adminId));
  return row;
}

function subjects(mail: RecordingMailSender, email: string): string[] {
  return mail.to(email).map((message) => message.subject);
}

describe("device enrolment with an e-mail code", () => {
  const harness = new DeviceCodeApp();
  let admin: EnrolledAdmin;

  beforeAll(async () => {
    await harness.start();
  });

  afterAll(async () => {
    await harness.close();
  });

  async function enrolledAdmin(): Promise<EnrolledAdmin> {
    admin = await enrolNewAdmin(harness.client, db);
    await harness.idle();
    return admin;
  }

  it("answers an unknown e-mail exactly like a known one, and sends nothing to it", async () => {
    const known = await enrolledAdmin();
    const unknown = fakeEmail();
    const forUnknown = await harness.post("/device-code", { email: unknown }).expect(202);
    const forKnown = await harness.post("/device-code", { email: known.email }).expect(202);
    expect(forUnknown.text).toBe("");
    expect(forKnown.text).toBe(forUnknown.text);
    expect(forKnown.headers["content-type"]).toBe(forUnknown.headers["content-type"]);
    expect(setCookies(forKnown.headers)).toEqual([]);

    await harness.idle();
    expect(harness.mail.to(unknown)).toEqual([]);
    expect(subjects(harness.mail, known.email)).toContain("KnopaGift: код для нового пристрою");
  });

  it("refuses to verify for an unknown e-mail with the generic error", async () => {
    const response = await harness.verify(fakeEmail(), "123456").expect(400);
    expect(codeOf(response.body)).toBe("device_code_failed");
  });

  it("stores the code as an HMAC, never the code or its plain hash", async () => {
    const enrolled = await enrolledAdmin();
    const code = await harness.newCode(enrolled.email);
    const row = await deviceCodeRow(enrolled.adminId);
    expect(row?.codeHash).toEqual(hashDeviceCode(DEV_ADMIN_CODE_SECRET, enrolled.adminId, code));
    expect(row?.codeHash).not.toEqual(createHash("sha256").update(code).digest());
    expect(row?.attempts).toBe(0);
    expect(row?.expiresAt.getTime()).toBeGreaterThan(Date.now() + 9 * 60_000);
  });

  it("returns registration options and a ticket for a correct code, but no session", async () => {
    const enrolled = await enrolledAdmin();
    const code = await harness.newCode(enrolled.email);
    const response = await harness.verify(enrolled.email, code).expect(200);
    expect(setCookies(response.headers)).toEqual([]);

    const body = response.body as AdminDeviceCodeVerifyResponse;
    expect(body.ticket).toMatch(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/);
    expect(body.options.authenticatorSelection).toMatchObject({
      residentKey: "required",
      userVerification: "required",
    });
    // The passkey the admin already has cannot be enrolled a second time.
    expect(body.options.excludeCredentials?.map((credential) => credential.id)).toEqual([
      enrolled.authenticator.credentials[0]?.id,
    ]);
    const row = await deviceCodeRow(enrolled.adminId);
    expect(row?.usedAt).not.toBeNull();
    const [challenge] = await db
      .select()
      .from(adminWebauthnChallenges)
      .where(eq(adminWebauthnChallenges.challenge, body.options.challenge));
    expect(challenge).toMatchObject({
      purpose: "registration",
      adminId: enrolled.adminId,
      deviceCodeId: row?.id,
      sessionId: null,
      enrolmentTokenId: null,
    });
    // Still one session: the one the enrolment link started.
    const sessions = await db
      .select()
      .from(adminSessions)
      .where(eq(adminSessions.adminId, enrolled.adminId));
    expect(sessions).toHaveLength(1);
  });

  it("enrols the new passkey with the ticket and only then signs the admin in", async () => {
    const enrolled = await enrolledAdmin();
    const { ticket, options } = await harness.ticketFor(enrolled.email);
    const laptop = new VirtualAuthenticator({ origin: ADMIN_ORIGIN });
    const credential = laptop.register(options);
    const response = await harness
      .post("/device-code/enrol", { ticket, credential, label: "Laptop" })
      .expect(200);

    const me = response.body as AdminMeResponse;
    expect(me.admin.id).toBe(enrolled.adminId);
    const cookie = sessionCookieOf(response.headers);
    await harness.client.get("/me", cookie).expect(200);
    const passkeys = await db
      .select()
      .from(adminPasskeys)
      .where(eq(adminPasskeys.adminId, enrolled.adminId));
    expect(passkeys.map((passkey) => passkey.label).sort()).toEqual(["Laptop", "Phone"]);
    // The code and its ticket are gone.
    expect(await deviceCodeRow(enrolled.adminId)).toBeUndefined();
    // The new passkey signs in.
    await harness.client.signIn(laptop);
  });

  it("notifies the admin of the code used and of the new passkey", async () => {
    const enrolled = await enrolledAdmin();
    harness.mail.sent.length = 0;
    const { ticket, options } = await harness.ticketFor(enrolled.email);
    const credential = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(options);
    await harness
      .post("/device-code/enrol", { ticket, credential, label: "Mama's iPad" })
      .expect(200);
    await harness.idle();

    const [codeMail, codeUsed, passkeyAdded] = harness.mail.to(enrolled.email);
    expect(codeMail?.subject).toBe("KnopaGift: код для нового пристрою");
    expect(codeUsed?.subject).toBe("KnopaGift: використано код для нового пристрою");
    expect(codeUsed?.text).toContain("Браузер: Safari / iOS");
    expect(codeUsed?.text).toMatch(/Час: .*\d{2}:\d{2}.*за варшавським часом/);
    expect(passkeyAdded?.subject).toBe("KnopaGift: додано новий ключ доступу");
    expect(passkeyAdded?.text).toContain("Пристрій: «Mama's iPad»");
    expect(passkeyAdded?.text).toContain("Браузер: Safari / iOS");
    expect(passkeyAdded?.text).toContain("видаліть цей ключ доступу");
    // Notifications never carry a code.
    expect(codeUsed?.text).not.toContain(codeIn(codeMail));
  });

  it("notifies the admin of a passkey enrolled with a link or added from a session", async () => {
    const enrolled = await enrolledAdmin();
    expect(subjects(harness.mail, enrolled.email)).toEqual([
      "KnopaGift: додано новий ключ доступу",
    ]);
    expect(harness.mail.to(enrolled.email)[0]?.text).toContain("Пристрій: «Phone»");

    await harness.client.stepUp(enrolled.authenticator, enrolled.cookie);
    const options = (
      await harness.client
        .post("/passkeys/registration/options", undefined, enrolled.cookie)
        .expect(200)
    ).body as PasskeyCreationOptions;
    const credential = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(options);
    await harness.client
      .post("/passkeys/registration/verify", { credential, label: "Key" }, enrolled.cookie)
      .expect(201);
    await harness.idle();
    expect(subjects(harness.mail, enrolled.email)).toHaveLength(2);
    expect(harness.mail.to(enrolled.email)[1]?.text).toContain("Пристрій: «Key»");
  });

  it("works for an admin who has no passkey at all (recovery)", async () => {
    const email = fakeEmail();
    const created = await createAdmin(db, { email, displayName: "Test Admin" });
    const { ticket, options } = await harness.ticketFor(email);
    expect(options.excludeCredentials).toEqual([]);
    const credential = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(options);
    const response = await harness
      .post("/device-code/enrol", { ticket, credential, label: "Phone" })
      .expect(200);
    expect((response.body as AdminMeResponse).admin.id).toBe(created.id);
  });

  it("refuses a wrong code and counts the attempt", async () => {
    const enrolled = await enrolledAdmin();
    const code = await harness.newCode(enrolled.email);
    const wrong = code === "000000" ? "000001" : "000000";
    const response = await harness.verify(enrolled.email, wrong).expect(400);
    expect(codeOf(response.body)).toBe("device_code_failed");
    expect((await deviceCodeRow(enrolled.adminId))?.attempts).toBe(1);
    // The right one still works.
    await harness.verify(enrolled.email, code).expect(200);
  });

  it("refuses an expired code, even the right one", async () => {
    const enrolled = await enrolledAdmin();
    const code = await harness.newCode(enrolled.email);
    await db
      .update(adminDeviceCodes)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(adminDeviceCodes.adminId, enrolled.adminId));
    expect(codeOf((await harness.verify(enrolled.email, code).expect(400)).body)).toBe(
      "device_code_failed",
    );
  });

  it("refuses a code used once already", async () => {
    const enrolled = await enrolledAdmin();
    const code = await harness.newCode(enrolled.email);
    await harness.verify(enrolled.email, code).expect(200);
    await harness.verify(enrolled.email, code).expect(400);
  });

  it("refuses the right code after 5 wrong attempts", async () => {
    const enrolled = await enrolledAdmin();
    const code = await harness.newCode(enrolled.email);
    const wrong = code === "000000" ? "000001" : "000000";
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await harness.verify(enrolled.email, wrong).expect(400);
    }
    await harness.verify(enrolled.email, code).expect(400);
    expect((await deviceCodeRow(enrolled.adminId))?.attempts).toBe(5);
  });

  it("makes exactly 5 comparisons when many wrong attempts arrive at once", async () => {
    const enrolled = await enrolledAdmin();
    const code = await harness.newCode(enrolled.email);
    const wrong = code === "000000" ? "000001" : "000000";
    const warn = vi.spyOn(Logger.prototype, "warn");

    const responses = await Promise.all(
      Array.from({ length: 25 }, () => harness.verify(enrolled.email, wrong)),
    );
    expect(responses.map((response) => response.status)).toEqual(Array(25).fill(400));
    expect((await deviceCodeRow(enrolled.adminId))?.attempts).toBe(5);
    const reasons = warn.mock.calls.map(([message]) => String(message));
    const adminTag = `admin=${enrolled.adminId}`;
    const compared = reasons.filter((m) => m.includes("reason=code_wrong") && m.includes(adminTag));
    const refused = reasons.filter(
      (m) => m.includes("reason=code_attempts_exhausted") && m.includes(adminTag),
    );
    expect(compared).toHaveLength(5);
    expect(refused).toHaveLength(20);

    await harness.verify(enrolled.email, code).expect(400);
  });

  it("invalidates the previous code when a new one is requested", async () => {
    const enrolled = await enrolledAdmin();
    const first = await harness.newCode(enrolled.email);
    const second = await harness.newCode(enrolled.email);
    if (first !== second) await harness.verify(enrolled.email, first).expect(400);
    await harness.verify(enrolled.email, second).expect(200);
  });

  it("invalidates a pending ticket when a new code is requested", async () => {
    const enrolled = await enrolledAdmin();
    const { ticket, options } = await harness.ticketFor(enrolled.email);
    await harness.requestCode(enrolled.email);
    const credential = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(options);
    await harness.post("/device-code/enrol", { ticket, credential, label: "Laptop" }).expect(400);
  });

  it("never signs in with a ticket alone: tampered, reused or expired tickets fail", async () => {
    const enrolled = await enrolledAdmin();
    const { ticket, options } = await harness.ticketFor(enrolled.email);
    const authenticator = new VirtualAuthenticator({ origin: ADMIN_ORIGIN });
    const credential = authenticator.register(options);

    const [id = "", secret = ""] = ticket.split(".");
    const tampered = `${id}.${secret.slice(0, -1)}${secret.endsWith("A") ? "B" : "A"}`;
    const refused = await harness
      .post("/device-code/enrol", { ticket: tampered, credential, label: "Laptop" })
      .expect(400);
    expect(codeOf(refused.body)).toBe("enrolment_failed");
    expect(setCookies(refused.headers)).toEqual([]);

    await harness.post("/device-code/enrol", { ticket, credential, label: "Laptop" }).expect(200);
    // Used: the row is gone, and a second passkey cannot ride on the same ticket.
    const again = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(options);
    await harness
      .post("/device-code/enrol", { ticket, credential: again, label: "Other" })
      .expect(400);

    const next = await harness.ticketFor(enrolled.email);
    await db
      .update(adminDeviceCodes)
      .set({ ticketExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(adminDeviceCodes.adminId, enrolled.adminId));
    const late = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(next.options);
    await harness
      .post("/device-code/enrol", { ticket: next.ticket, credential: late, label: "Late" })
      .expect(400);
  });

  it("deletes a live code and its ticket when the admin signs out on all devices", async () => {
    const enrolled = await enrolledAdmin();
    const { ticket, options } = await harness.ticketFor(enrolled.email);
    await harness.client.post("/sign-out-everywhere", undefined, enrolled.cookie).expect(204);
    expect(await deviceCodeRow(enrolled.adminId)).toBeUndefined();
    const credential = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(options);
    await harness.post("/device-code/enrol", { ticket, credential, label: "Laptop" }).expect(400);
  });

  it("rejects a label with a line break before anything is checked", async () => {
    const enrolled = await enrolledAdmin();
    const { ticket, options } = await harness.ticketFor(enrolled.email);
    const credential = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(options);
    const response = await harness
      .post("/device-code/enrol", { ticket, credential, label: "Phone\n\nЦе були ви" })
      .expect(400);
    expect(codeOf(response.body)).toBe("validation_failed");
  });

  it("refuses a passkey that answers another ceremony's challenge", async () => {
    const enrolled = await enrolledAdmin();
    const { ticket } = await harness.ticketFor(enrolled.email);
    await harness.client.stepUp(enrolled.authenticator, enrolled.cookie);
    const sessionOptions = (
      await harness.client
        .post("/passkeys/registration/options", undefined, enrolled.cookie)
        .expect(200)
    ).body as PasskeyCreationOptions;
    const credential = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(sessionOptions);
    await harness.post("/device-code/enrol", { ticket, credential, label: "Laptop" }).expect(400);
  });

  it("logs a failed e-mail, gives the slot back and leaves no unhandled rejection", async () => {
    const enrolled = await enrolledAdmin();
    const error = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      harness.mail.failNext = 1;
      await harness.post("/device-code", { email: enrolled.email }).expect(202);
      await harness.idle();
      expect(error).toHaveBeenCalledWith("device code request failed error=Error");
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});

describe("lockout after repeated wrong guesses", () => {
  const harness = new DeviceCodeApp();
  const LOCKED_SUBJECT = "KnopaGift: коди для нового пристрою заблоковано на добу";
  const CODE_SUBJECT = "KnopaGift: код для нового пристрою";
  const DAY_MS = 24 * 60 * 60_000;

  beforeAll(async () => {
    await harness.start();
  });

  afterAll(async () => {
    await harness.close();
  });

  async function newAdmin(): Promise<{ id: string; email: string }> {
    const email = fakeEmail();
    const admin = await createAdmin(db, { email, displayName: "Test Admin" });
    return { id: admin.id, email };
  }

  /** Requests a code and enters `guesses` wrong ones (5: until its attempts run out). */
  async function guessWrong(email: string, guesses = 5): Promise<string> {
    const code = await harness.newCode(email);
    const wrong = code === "000000" ? "000001" : "000000";
    for (let attempt = 0; attempt < guesses; attempt += 1) {
      await harness.verify(email, wrong).expect(400);
    }
    await harness.idle();
    return code;
  }

  async function lockedUntil(adminId: string): Promise<Date | null> {
    const [row] = await db
      .select({ lockedUntil: admins.deviceCodesLockedUntil })
      .from(admins)
      .where(eq(admins.id, adminId));
    return row?.lockedUntil ?? null;
  }

  async function failuresOf(adminId: string) {
    return db
      .select()
      .from(adminDeviceCodeFailures)
      .where(eq(adminDeviceCodeFailures.adminId, adminId));
  }

  async function ageFailures(adminId: string): Promise<void> {
    await db
      .update(adminDeviceCodeFailures)
      .set({ failedAt: new Date(Date.now() - DAY_MS - 1000) })
      .where(eq(adminDeviceCodeFailures.adminId, adminId));
  }

  function count(email: string, subject: string): number {
    return subjects(harness.mail, email).filter((value) => value === subject).length;
  }

  it("blocks new codes for 24 hours at the 15th wrong guess and warns once", async () => {
    const admin = await newAdmin();
    await guessWrong(admin.email);
    await guessWrong(admin.email);
    const live = await guessWrong(admin.email, 4);
    expect(await failuresOf(admin.id)).toHaveLength(14);
    expect(await lockedUntil(admin.id)).toBeNull();
    expect(count(admin.email, LOCKED_SUBJECT)).toBe(0);

    const before = Date.now();
    await harness.verify(admin.email, live === "000000" ? "000001" : "000000").expect(400);
    await harness.idle();
    const until = await lockedUntil(admin.id);
    expect(until?.getTime()).toBeGreaterThanOrEqual(before + DAY_MS - 1000);
    expect(until?.getTime()).toBeLessThanOrEqual(Date.now() + DAY_MS);
    expect(count(admin.email, LOCKED_SUBJECT)).toBe(1);
    const warning = harness.mail
      .to(admin.email)
      .find((message) => message.subject === LOCKED_SUBJECT);
    expect(warning?.text).toContain("за варшавським часом");
    expect(warning?.text).toContain("попросіть іншого адміністратора");

    // More wrong guesses never send another warning.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await harness.verify(admin.email, "123456").expect(400);
    }
    await harness.idle();
    expect(count(admin.email, LOCKED_SUBJECT)).toBe(1);
  });

  it("counts wrong guesses across codes that are replaced before they run out", async () => {
    const admin = await newAdmin();
    // 4 wrong guesses, then a new code: no code is ever exhausted.
    for (let code = 0; code < 3; code += 1) await guessWrong(admin.email, 4);
    expect(await lockedUntil(admin.id)).toBeNull();
    await guessWrong(admin.email, 3);
    expect(await failuresOf(admin.id)).toHaveLength(15);
    expect(await lockedUntil(admin.id)).not.toBeNull();
    expect(count(admin.email, LOCKED_SUBJECT)).toBe(1);
  });

  it("counts wrong guesses on a code that then expired", async () => {
    const admin = await newAdmin();
    for (let code = 0; code < 3; code += 1) {
      await guessWrong(admin.email, 4);
      await db
        .update(adminDeviceCodes)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(adminDeviceCodes.adminId, admin.id));
    }
    expect(await failuresOf(admin.id)).toHaveLength(12);
    expect(await lockedUntil(admin.id)).toBeNull();

    // The last code expires without being replaced: its guesses still count.
    const code = await harness.newCode(admin.email);
    const wrong = code === "000000" ? "000001" : "000000";
    await harness.verify(admin.email, wrong).expect(400);
    await harness.verify(admin.email, wrong).expect(400);
    await db
      .update(adminDeviceCodes)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(adminDeviceCodes.adminId, admin.id));
    await harness.idle();
    expect(await failuresOf(admin.id)).toHaveLength(14);
    // The 15th, on the next code, starts the lockout.
    await guessWrong(admin.email, 1);
    expect(await lockedUntil(admin.id)).not.toBeNull();
    expect(count(admin.email, LOCKED_SUBJECT)).toBe(1);
  });

  it("never locks an admin out for a mistyped code or two", async () => {
    const admin = await newAdmin();
    const code = await guessWrong(admin.email, 2);
    await harness.verify(admin.email, code).expect(200);
    expect(await lockedUntil(admin.id)).toBeNull();
    // The two wrong guesses still count, though the code was then used.
    expect(await failuresOf(admin.id)).toHaveLength(2);
  });

  it("answers 202 while blocked but sends no code, so the lockout is invisible", async () => {
    const admin = await newAdmin();
    for (let code = 0; code < 3; code += 1) await guessWrong(admin.email);
    const codesBefore = count(admin.email, CODE_SUBJECT);

    const blocked = await harness.post("/device-code", { email: admin.email }).expect(202);
    const unknown = await harness.post("/device-code", { email: fakeEmail() }).expect(202);
    expect(blocked.text).toBe(unknown.text);
    await harness.idle();
    expect(count(admin.email, CODE_SUBJECT)).toBe(codesBefore);
    expect(count(admin.email, LOCKED_SUBJECT)).toBe(1);
  });

  it("sends codes again once the lockout has ended", async () => {
    const admin = await newAdmin();
    for (let code = 0; code < 3; code += 1) await guessWrong(admin.email);
    await db
      .update(admins)
      .set({ deviceCodesLockedUntil: new Date(Date.now() - 1000) })
      .where(eq(admins.id, admin.id));
    // The wrong guesses are 24 hours old by the time a lockout ends.
    await ageFailures(admin.id);
    const code = await harness.newCode(admin.email);
    await harness.verify(admin.email, code).expect(200);
  });

  it("counts only wrong guesses within the last 24 hours, and prunes older ones", async () => {
    const admin = await newAdmin();
    await guessWrong(admin.email);
    await guessWrong(admin.email);
    await ageFailures(admin.id);
    await guessWrong(admin.email);
    expect(await lockedUntil(admin.id)).toBeNull();
    expect(count(admin.email, LOCKED_SUBJECT)).toBe(0);
    expect(await failuresOf(admin.id)).toHaveLength(5);
  });

  it("records only the guesses compared, however many arrive at once", async () => {
    const admin = await newAdmin();
    const code = await harness.newCode(admin.email);
    const wrong = code === "000000" ? "000001" : "000000";
    await Promise.all(Array.from({ length: 15 }, () => harness.verify(admin.email, wrong)));
    await harness.idle();
    expect(await failuresOf(admin.id)).toHaveLength(5);
  });

  it("starts exactly one lockout when the threshold is crossed by concurrent guesses", async () => {
    const admin = await newAdmin();
    await guessWrong(admin.email);
    await guessWrong(admin.email);
    const code = await harness.newCode(admin.email);
    const wrong = code === "000000" ? "000001" : "000000";
    await Promise.all(Array.from({ length: 5 }, () => harness.verify(admin.email, wrong)));
    await harness.idle();
    expect(await failuresOf(admin.id)).toHaveLength(15);
    expect(await lockedUntil(admin.id)).not.toBeNull();
    expect(count(admin.email, LOCKED_SUBJECT)).toBe(1);
  });

  it("never under-counts concurrent recordings, and starts the lockout once", async () => {
    const admin = await newAdmin();
    const results = await Promise.all(
      Array.from({ length: 20 }, () => recordWrongGuess(db, admin.id, new Date())),
    );
    // 15 recorded; the 15th started the lockout; the rest came during it and were not recorded.
    expect(results.filter((result) => result !== null)).toHaveLength(1);
    expect(await failuresOf(admin.id)).toHaveLength(15);
  });

  it("refuses to issue a code under the lock once a lockout is recorded", async () => {
    const admin = await newAdmin();
    for (let code = 0; code < 3; code += 1) await guessWrong(admin.email);
    // Past the cheap first check, e.g. a request that read the lockout before it was committed.
    const hash = hashDeviceCode(DEV_ADMIN_CODE_SECRET, admin.id, "123456");
    await expect(issueDeviceCode(db, admin.id, hash, new Date())).rejects.toBeInstanceOf(
      DeviceCodesLockedError,
    );
    expect(await deviceCodeRow(admin.id)).toBeUndefined();
  });

  it("deletes the live code when a lockout starts", async () => {
    const admin = await newAdmin();
    await guessWrong(admin.email);
    await guessWrong(admin.email);
    // A live code with 4 wrong guesses; the 15th guess, recorded now, starts the lockout.
    const code = await guessWrong(admin.email, 4);
    expect(await deviceCodeRow(admin.id)).toBeDefined();
    expect(await recordWrongGuess(db, admin.id, new Date())).not.toBeNull();
    expect(await deviceCodeRow(admin.id)).toBeUndefined();
    await harness.verify(admin.email, code).expect(400);
  });

  it("never blocks an enrolment link from the CLI", async () => {
    const admin = await newAdmin();
    for (let code = 0; code < 3; code += 1) await guessWrong(admin.email);
    expect(await lockedUntil(admin.id)).not.toBeNull();

    const result = await runAdminCommand(db, parseAdminCommand(["enrol", "--email", admin.email]), {
      adminOrigin: ADMIN_ORIGIN,
      now: new Date(),
    });
    const token = result.link.split("#token=")[1] ?? "";
    const credential = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(
      await harness.client.enrolmentOptions(token),
    );
    const response = await harness.client
      .post("/enrolment/verify", { token, credential, label: "Phone" })
      .expect(200);
    expect((response.body as AdminMeResponse).admin.id).toBe(admin.id);
  });
});

describe("new registration options for a ticket", () => {
  const harness = new DeviceCodeApp();

  beforeAll(async () => {
    await harness.start();
  });

  afterAll(async () => {
    await harness.close();
  });

  async function ticketForNewAdmin(): Promise<AdminDeviceCodeVerifyResponse & { adminId: string }> {
    const email = fakeEmail();
    const admin = await createAdmin(db, { email, displayName: "Test Admin" });
    return { ...(await harness.ticketFor(email)), adminId: admin.id };
  }

  async function options(ticket: string): Promise<PasskeyCreationOptions> {
    const response = await harness.post("/device-code/options", { ticket }).expect(200);
    return response.body as PasskeyCreationOptions;
  }

  async function challengesOf(adminId: string): Promise<string[]> {
    const rows = await db
      .select({ challenge: adminWebauthnChallenges.challenge })
      .from(adminWebauthnChallenges)
      .where(eq(adminWebauthnChallenges.adminId, adminId));
    return rows.map((row) => row.challenge);
  }

  it("replaces the previous challenge: only the newest options enrol", async () => {
    const { ticket, options: first, adminId } = await ticketForNewAdmin();
    const second = await options(ticket);
    expect(second.challenge).not.toBe(first.challenge);
    expect(await challengesOf(adminId)).toEqual([second.challenge]);

    const stale = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(first);
    await harness
      .post("/device-code/enrol", { ticket, credential: stale, label: "Old" })
      .expect(400);
    // The failed enrolment used the newest challenge up too, but not the ticket.
    const third = await options(ticket);
    const credential = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(third);
    await harness.post("/device-code/enrol", { ticket, credential, label: "Phone" }).expect(200);
  });

  it("allows at most 5 options calls per ticket", async () => {
    const { ticket } = await ticketForNewAdmin();
    for (let call = 0; call < 5; call += 1) await options(ticket);
    const refused = await harness.post("/device-code/options", { ticket }).expect(400);
    expect(codeOf(refused.body)).toBe("enrolment_failed");
  });

  it("allows exactly 5 of many concurrent options calls, and keeps one challenge", async () => {
    const { ticket, adminId } = await ticketForNewAdmin();
    const responses = await Promise.all(
      Array.from({ length: 10 }, () => harness.post("/device-code/options", { ticket })),
    );
    const granted = responses.filter((response) => response.status === 200);
    expect(granted).toHaveLength(5);
    expect(responses.filter((response) => response.status === 400)).toHaveLength(5);
    const remaining = await challengesOf(adminId);
    expect(remaining).toHaveLength(1);
    const last = granted
      .map((response) => response.body as PasskeyCreationOptions)
      .find((options) => options.challenge === remaining[0]);
    expect(last).toBeDefined();
    const credential = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(
      last as PasskeyCreationOptions,
    );
    await harness.post("/device-code/enrol", { ticket, credential, label: "Phone" }).expect(200);
  });

  it("never extends the ticket: it still expires 10 minutes after its issue", async () => {
    const { ticket, ticketExpiresAt, adminId } = await ticketForNewAdmin();
    await options(ticket);
    const row = await deviceCodeRow(adminId);
    expect(row?.ticketExpiresAt?.toISOString()).toBe(ticketExpiresAt);

    await db
      .update(adminDeviceCodes)
      .set({ ticketExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(adminDeviceCodes.adminId, adminId));
    await harness.post("/device-code/options", { ticket }).expect(400);
  });

  it("refuses a tampered ticket, and one already used", async () => {
    const { ticket, options: first } = await ticketForNewAdmin();
    const [id = "", secret = ""] = ticket.split(".");
    const tampered = `${id}.${secret.slice(0, -1)}${secret.endsWith("A") ? "B" : "A"}`;
    await harness.post("/device-code/options", { ticket: tampered }).expect(400);

    const credential = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(first);
    await harness.post("/device-code/enrol", { ticket, credential, label: "Phone" }).expect(200);
    await harness.post("/device-code/options", { ticket }).expect(400);
  });

  it("is limited per ticket", async () => {
    const limited = new DeviceCodeApp({
      adminAuthRateLimits: {
        ip: { limit: 100, ttlMs: 60_000 },
        account: { limit: 2, ttlMs: 60_000 },
      },
    });
    await limited.start();
    try {
      const ticket = (id: string) => `${id}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`;
      const first = ticket("00000000-0000-7000-8000-000000000001");
      await limited.post("/device-code/options", { ticket: first }).expect(400);
      await limited.post("/device-code/options", { ticket: first }).expect(400);
      await limited.post("/device-code/options", { ticket: first }).expect(429);
      const other = ticket("00000000-0000-7000-8000-000000000002");
      await limited.post("/device-code/options", { ticket: other }).expect(400);
    } finally {
      await limited.close();
    }
  });

  it("is limited per IP address", async () => {
    const limited = new DeviceCodeApp({
      adminAuthRateLimits: {
        ip: { limit: 2, ttlMs: 60_000 },
        account: { limit: 100, ttlMs: 60_000 },
      },
    });
    await limited.start();
    try {
      const ticket =
        "00000000-0000-7000-8000-000000000000.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
      await limited.post("/device-code/options", { ticket }).expect(400);
      await limited.post("/device-code/options", { ticket }).expect(400);
      await limited.post("/device-code/options", { ticket }).expect(429);
    } finally {
      await limited.close();
    }
  });
});

describe("rate limits on codes and outgoing mail", () => {
  it("sends at most 3 codes per address in 15 minutes and keeps the last one valid", async () => {
    const harness = new DeviceCodeApp({ adminMailLimits: undefined });
    await harness.start();
    try {
      const email = fakeEmail();
      await createAdmin(db, { email, displayName: "Test Admin" });
      for (let request = 0; request < 4; request += 1) await harness.requestCode(email);
      const codes = harness.mail.to(email);
      expect(codes).toHaveLength(3);
      // The fourth request changed nothing: the third code still works.
      await harness.verify(email, codeIn(codes[2])).expect(200);
    } finally {
      await harness.close();
    }
  });

  it("counts only mails actually sent: unknown addresses and failures do not use the limits", async () => {
    const harness = new DeviceCodeApp({
      adminMailLimits: {
        codesPerAddress: { limit: 1, windowMs: 60_000 },
        overall: { limit: 2, windowMs: 60_000 },
      },
    });
    await harness.start();
    vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    try {
      for (let request = 0; request < 5; request += 1) await harness.requestCode(fakeEmail());
      const emails = [fakeEmail(), fakeEmail(), fakeEmail()];
      for (const email of emails) await createAdmin(db, { email, displayName: "Test Admin" });

      // A failed send gives both slots back.
      harness.mail.failNext = 1;
      await harness.requestCode(emails[0] ?? "");
      expect(harness.mail.sent).toHaveLength(0);

      for (const email of emails) await harness.requestCode(email);
      expect(harness.mail.sent.map((message) => message.to)).toEqual(emails.slice(0, 2));

      // A security notification is sent even over the overall limit.
      const { ticket, options } = (
        await harness
          .verify(emails[0] ?? "", codeIn(harness.mail.to(emails[0] ?? "")[0]))
          .expect(200)
      ).body as AdminDeviceCodeVerifyResponse;
      const credential = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(options);
      await harness.post("/device-code/enrol", { ticket, credential, label: "Phone" }).expect(200);
      await harness.idle();
      expect(subjects(harness.mail, emails[0] ?? "")).toEqual([
        "KnopaGift: код для нового пристрою",
        "KnopaGift: використано код для нового пристрою",
        "KnopaGift: додано новий ключ доступу",
      ]);
    } finally {
      await harness.close();
    }
  });

  it("limits code requests and verifications per e-mail address", async () => {
    const harness = new DeviceCodeApp({
      adminAuthRateLimits: {
        ip: { limit: 100, ttlMs: 60_000 },
        account: { limit: 2, ttlMs: 60_000 },
      },
    });
    await harness.start();
    try {
      const email = fakeEmail();
      await harness.post("/device-code", { email }).expect(202);
      await harness.post("/device-code", { email: ` ${email.toUpperCase()} ` }).expect(202);
      const limited = await harness.post("/device-code", { email }).expect(429);
      expect(codeOf(limited.body)).toBe("rate_limited");
      await harness.post("/device-code", { email: fakeEmail() }).expect(202);

      await harness.verify(email, "123456").expect(400);
      await harness.verify(email, "123456").expect(400);
      await harness.verify(email, "123456").expect(429);
      await harness.idle();
    } finally {
      await harness.close();
    }
  });
});
