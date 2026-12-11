// Admin enrolment, sign-in and sessions (ADR-0006, #50) against a real PostgreSQL 18, with a
// software authenticator that signs real WebAuthn responses: nothing is mocked or skipped.
import type { AdminMeResponse } from "@knopagift/contracts";
import { Logger } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { eq } from "drizzle-orm";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createAdmin, issueEnrolmentToken } from "../src/admin-auth/enrolment";
import { parseToken } from "../src/admin-auth/tokens";
import { createDatabase } from "../src/db/database";
import type { Database } from "../src/db/database.tokens";
import {
  adminEnrolmentTokens,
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
  tokenOf,
} from "./support/admin-auth-helpers";
import { RELAXED_RATE_LIMITS, createTestApp } from "./support/test-app";
import { createTestDatabase, type TestDatabase } from "./support/test-database";
import { VirtualAuthenticator } from "./support/virtual-authenticator";

const DAY_MS = 24 * 60 * 60 * 1000;

let database: TestDatabase;
let pool: Pool;
let db: Database;
let app: NestExpressApplication;
let client: AdminClient;

async function newEnrolmentToken(): Promise<{ adminId: string; token: string }> {
  const admin = await createAdmin(db, { email: fakeEmail(), displayName: "Test Admin" });
  const { token } = await issueEnrolmentToken(db, admin.id, new Date());
  return { adminId: admin.id, token };
}

function codeOf(body: unknown): string | undefined {
  return (body as { code?: string }).code;
}

async function sessionRow(cookie: string) {
  const parsed = parseToken(tokenOf(cookie));
  if (!parsed) throw new Error("Not a session token");
  const [row] = await db.select().from(adminSessions).where(eq(adminSessions.id, parsed.id));
  return row;
}

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  pool = new Pool({ connectionString: database.url });
  db = createDatabase(pool);
  app = await createTestApp(
    { NODE_ENV: "test", DATABASE_URL: database.url, ADMIN_ORIGIN },
    { adminAuthRateLimits: RELAXED_RATE_LIMITS },
  );
  client = new AdminClient(app);
});

afterAll(async () => {
  await app.close();
  await pool.end();
  await database.drop();
});

describe("enrolment with a one-time link", () => {
  it("enrols a discoverable passkey with user verification and signs the admin in", async () => {
    const { adminId, token } = await newEnrolmentToken();
    const options = await client.enrolmentOptions(token);
    expect(options.rp).toEqual({ id: "localhost", name: "KnopaGift Admin" });
    expect(options.authenticatorSelection).toMatchObject({
      residentKey: "required",
      requireResidentKey: true,
      userVerification: "required",
    });
    expect(options.attestation).toBe("none");
    // The user handle is the admin's id, never the e-mail.
    expect(Buffer.from(options.user.id, "base64url").toString("hex")).toBe(
      adminId.replaceAll("-", ""),
    );

    const authenticator = new VirtualAuthenticator({ origin: ADMIN_ORIGIN });
    const credential = authenticator.register(options, { credProps: { rk: true } });
    const response = await client
      .post("/enrolment/verify", { token, credential, label: "  My phone " })
      .expect(200);

    const me = response.body as AdminMeResponse;
    expect(me.admin.id).toBe(adminId);
    expect(me.session.stepUpValidUntil).not.toBeNull();
    const [cookie] = setCookies(response.headers);
    expect(cookie).toMatch(/^__Host-kg_admin=[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}; /);
    for (const flag of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/", "Max-Age=2592000"]) {
      expect(cookie).toContain(flag);
    }
    expect(cookie).not.toMatch(/Domain=/i);

    const [passkey] = await db
      .select()
      .from(adminPasskeys)
      .where(eq(adminPasskeys.adminId, adminId));
    expect(passkey).toMatchObject({
      credentialId: credential.id,
      label: "My phone",
      counter: 0,
      backedUp: true,
      transports: ["internal", "hybrid"],
    });
    const [tokenRow] = await db
      .select()
      .from(adminEnrolmentTokens)
      .where(eq(adminEnrolmentTokens.adminId, adminId));
    expect(tokenRow?.usedAt).not.toBeNull();

    // The session works.
    const meAgain = await client.get("/me", sessionCookieOf(response.headers)).expect(200);
    expect((meAgain.body as AdminMeResponse).admin.id).toBe(adminId);
  });

  it("never stores a token or secret, only the hash of the secret", async () => {
    const { adminId, token } = await newEnrolmentToken();
    const parsed = parseToken(token);
    const [row] = await db
      .select()
      .from(adminEnrolmentTokens)
      .where(eq(adminEnrolmentTokens.adminId, adminId));
    expect(row?.id).toBe(parsed?.id);
    expect(row?.secretHash).toHaveLength(32);
    expect(Buffer.from(row?.secretHash ?? []).toString("base64url")).not.toBe(parsed?.secret);

    const enrolled = await enrolNewAdmin(client, db);
    const session = await sessionRow(enrolled.cookie);
    expect(session?.secretHash).toHaveLength(32);
    expect(JSON.stringify(session)).not.toContain(parseToken(tokenOf(enrolled.cookie))?.secret);
  });

  it("refuses an expired link", async () => {
    const { adminId, token } = await newEnrolmentToken();
    await db
      .update(adminEnrolmentTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(adminEnrolmentTokens.adminId, adminId));
    const response = await client.post("/enrolment/options", { token }).expect(400);
    expect(codeOf(response.body)).toBe("enrolment_failed");
  });

  it("refuses a link that expired between options and verify", async () => {
    const { adminId, token } = await newEnrolmentToken();
    const credential = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(
      await client.enrolmentOptions(token),
    );
    await db
      .update(adminEnrolmentTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(adminEnrolmentTokens.adminId, adminId));
    await client.post("/enrolment/verify", { token, label: "Phone", credential }).expect(400);
  });

  it("refuses a link that was used", async () => {
    const { token } = await newEnrolmentToken();
    const authenticator = new VirtualAuthenticator({ origin: ADMIN_ORIGIN });
    const firstOptions = await client.enrolmentOptions(token);
    // A second options request while the link is still unused, to try verify twice.
    const secondOptions = await client.enrolmentOptions(token);
    await client
      .post("/enrolment/verify", {
        token,
        label: "Phone",
        credential: authenticator.register(firstOptions),
      })
      .expect(200);

    const reused = await client
      .post("/enrolment/verify", {
        token,
        label: "Phone",
        credential: authenticator.register(secondOptions),
      })
      .expect(400);
    expect(codeOf(reused.body)).toBe("enrolment_failed");
    await client.post("/enrolment/options", { token }).expect(400);
  });

  it("refuses a link with a tampered secret or an unknown id", async () => {
    const { token } = await newEnrolmentToken();
    const parsed = parseToken(token);
    if (!parsed) throw new Error("Bad token");
    const flipped = parsed.secret.startsWith("A") ? "B" : "A";
    for (const tampered of [
      `${parsed.id}.${flipped}${parsed.secret.slice(1)}`,
      `0193f7a0-0000-7000-8000-000000000099.${parsed.secret}`,
      "not-a-token",
    ]) {
      const response = await client.post("/enrolment/options", { token: tampered }).expect(400);
      expect(codeOf(response.body)).toBe("enrolment_failed");
    }
  });

  it("revokes the previous link when a new one is issued", async () => {
    const { adminId, token: first } = await newEnrolmentToken();
    const { token: second } = await issueEnrolmentToken(db, adminId, new Date());
    await client.post("/enrolment/options", { token: first }).expect(400);
    await client.enrolmentOptions(second);
  });

  it("refuses a credential that is already enrolled, and keeps the link usable", async () => {
    const existing = await enrolNewAdmin(client, db);
    const takenId = existing.authenticator.credentials[0]?.id ?? "";
    const { token } = await newEnrolmentToken();
    const authenticator = new VirtualAuthenticator({ origin: ADMIN_ORIGIN });
    const duplicate = authenticator.register(await client.enrolmentOptions(token), {
      credentialId: takenId,
    });
    const response = await client
      .post("/enrolment/verify", { token, label: "Phone", credential: duplicate })
      .expect(400);
    expect(codeOf(response.body)).toBe("enrolment_failed");

    // The transaction rolled back: the link is not used up.
    const fresh = authenticator.register(await client.enrolmentOptions(token));
    await client
      .post("/enrolment/verify", { token, label: "Phone", credential: fresh })
      .expect(200);
  });

  it("replaces the session the browser already had", async () => {
    const previous = await enrolNewAdmin(client, db);
    const { token } = await newEnrolmentToken();
    const credential = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(
      await client.enrolmentOptions(token),
    );
    const response = await client
      .post("/enrolment/verify", { token, label: "Phone", credential }, previous.cookie)
      .expect(200);
    await client.get("/me", sessionCookieOf(response.headers)).expect(200);
    await client.get("/me", previous.cookie).expect(401);
  });

  it("refuses a registration without user verification", async () => {
    const { token } = await newEnrolmentToken();
    const credential = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(
      await client.enrolmentOptions(token),
      { userVerified: false },
    );
    await client.post("/enrolment/verify", { token, label: "Phone", credential }).expect(400);
  });

  it("refuses a credential the browser reports as not discoverable", async () => {
    const { token } = await newEnrolmentToken();
    const credential = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(
      await client.enrolmentOptions(token),
      { credProps: { rk: false } },
    );
    await client.post("/enrolment/verify", { token, label: "Phone", credential }).expect(400);
  });

  it("refuses a registration made for another origin (phishing)", async () => {
    const { token } = await newEnrolmentToken();
    const credential = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(
      await client.enrolmentOptions(token),
      { origin: "https://admin.knopagift.evil" },
    );
    await client.post("/enrolment/verify", { token, label: "Phone", credential }).expect(400);
  });

  it("refuses a challenge issued for another ceremony or another link", async () => {
    const { token } = await newEnrolmentToken();
    const { token: otherToken } = await newEnrolmentToken();
    const options = await client.enrolmentOptions(token);
    const authenticator = new VirtualAuthenticator({ origin: ADMIN_ORIGIN });

    // A sign-in challenge answered as a registration.
    const signIn = await client.signInOptions();
    await client
      .post("/enrolment/verify", {
        token,
        label: "Phone",
        credential: authenticator.register(options, { challenge: signIn.challenge }),
      })
      .expect(400);

    // Another link's challenge.
    const otherOptions = await client.enrolmentOptions(otherToken);
    await client
      .post("/enrolment/verify", {
        token,
        label: "Phone",
        credential: authenticator.register(options, { challenge: otherOptions.challenge }),
      })
      .expect(400);
  });
});

describe("sign-in", () => {
  it("signs in with a discoverable passkey and no e-mail, in a new session", async () => {
    const enrolled = await enrolNewAdmin(client, db);
    const options = await client.signInOptions();
    expect(options.userVerification).toBe("required");
    expect(options.allowCredentials ?? []).toEqual([]);

    const credential = enrolled.authenticator.authenticate(options);
    const response = await client.post("/sign-in/verify", { credential }).expect(200);
    const cookie = sessionCookieOf(response.headers);
    expect(cookie).not.toBe(enrolled.cookie);
    expect((response.body as AdminMeResponse).admin).toEqual({
      id: enrolled.adminId,
      email: enrolled.email,
      displayName: "Test Admin",
    });
    await client.get("/me", cookie).expect(200);

    const [passkey] = await db
      .select()
      .from(adminPasskeys)
      .where(eq(adminPasskeys.adminId, enrolled.adminId));
    expect(passkey?.lastUsedAt).not.toBeNull();
  });

  it("replaces the session the browser already had (no session fixation)", async () => {
    const enrolled = await enrolNewAdmin(client, db);
    const credential = enrolled.authenticator.authenticate(await client.signInOptions());
    const response = await client
      .post("/sign-in/verify", { credential }, enrolled.cookie)
      .expect(200);
    await client.get("/me", sessionCookieOf(response.headers)).expect(200);
    await client.get("/me", enrolled.cookie).expect(401);
  });

  it("refuses a replayed response: a challenge verifies once", async () => {
    const enrolled = await enrolNewAdmin(client, db);
    const credential = enrolled.authenticator.authenticate(await client.signInOptions());
    await client.post("/sign-in/verify", { credential }).expect(200);
    const replay = await client.post("/sign-in/verify", { credential }).expect(401);
    expect(codeOf(replay.body)).toBe("sign_in_failed");
  });

  it("refuses an expired challenge, and deletes it", async () => {
    const enrolled = await enrolNewAdmin(client, db);
    const options = await client.signInOptions();
    await db
      .update(adminWebauthnChallenges)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(adminWebauthnChallenges.challenge, options.challenge));
    const credential = enrolled.authenticator.authenticate(options);
    await client.post("/sign-in/verify", { credential }).expect(401);
    const left = await db
      .select()
      .from(adminWebauthnChallenges)
      .where(eq(adminWebauthnChallenges.challenge, options.challenge));
    expect(left).toEqual([]);
  });

  it("refuses a challenge that was never issued, or issued for a step-up", async () => {
    const enrolled = await enrolNewAdmin(client, db);
    const options = await client.signInOptions();
    const invented = enrolled.authenticator.authenticate(options, {
      challenge: Buffer.from("invented").toString("base64url"),
    });
    await client.post("/sign-in/verify", { credential: invented }).expect(401);

    const stepUp = await client.stepUpOptions(enrolled.cookie);
    const crossCeremony = enrolled.authenticator.authenticate(options, {
      challenge: stepUp.challenge,
    });
    await client.post("/sign-in/verify", { credential: crossCeremony }).expect(401);
  });

  it("refuses an unknown passkey, a missing user verification, a wrong origin or user handle", async () => {
    const enrolled = await enrolNewAdmin(client, db);
    const stranger = new VirtualAuthenticator({ origin: ADMIN_ORIGIN });
    stranger.register(await client.enrolmentOptions((await newEnrolmentToken()).token));

    const attempts = [
      stranger.authenticate(await client.signInOptions()),
      enrolled.authenticator.authenticate(await client.signInOptions(), { userVerified: false }),
      enrolled.authenticator.authenticate(await client.signInOptions(), {
        origin: "https://admin.knopagift.evil",
      }),
      enrolled.authenticator.authenticate(await client.signInOptions(), { userHandle: null }),
      enrolled.authenticator.authenticate(await client.signInOptions(), {
        userHandle: Buffer.from("someone else").toString("base64url"),
      }),
    ];
    const warn = vi.spyOn(Logger.prototype, "warn");
    const bodies = [];
    try {
      for (const credential of attempts) {
        const response = await client.post("/sign-in/verify", { credential }).expect(401);
        // No session cookie is set.
        expect(setCookies(response.headers).filter((c) => /^__Host-kg_admin=[^;]/.test(c))).toEqual(
          [],
        );
        bodies.push(response.body as unknown);
      }
      // Each attempt failed for its own reason, which only the log knows.
      const reasons = warn.mock.calls.map((call) => /reason=(\w+)/.exec(String(call[0]))?.[1]);
      expect(reasons).toEqual([
        "unknown_credential",
        "assertion_invalid",
        "assertion_invalid",
        "user_handle_mismatch",
        "user_handle_mismatch",
      ]);
      const details = warn.mock.calls.map((call) => String(call[0]));
      expect(details[1]).toMatch(/user verification/i);
      expect(details[2]).toMatch(/origin/i);
    } finally {
      warn.mockRestore();
    }
    // One generic error: the client cannot tell why it failed.
    for (const body of bodies) {
      expect(body).toEqual({
        type: "about:blank",
        title: "Unauthorized",
        status: 401,
        code: "sign_in_failed",
      });
    }
  });

  it("accepts a counter that stays 0 (synced passkeys)", async () => {
    const enrolled = await enrolNewAdmin(client, db, { counter: "zero" });
    await client.signIn(enrolled.authenticator);
    await client.signIn(enrolled.authenticator);
  });

  it("refuses a non-zero counter that does not increase (a cloned authenticator)", async () => {
    const enrolled = await enrolNewAdmin(client, db, { counter: "increment" });
    await client.signIn(enrolled.authenticator); // counter 2 (1 was the registration)
    const [passkey] = await db
      .select()
      .from(adminPasskeys)
      .where(eq(adminPasskeys.adminId, enrolled.adminId));
    expect(passkey?.counter).toBe(2);

    for (const counter of [2, 1, 0]) {
      const clone = enrolled.authenticator.authenticate(await client.signInOptions(), { counter });
      await client.post("/sign-in/verify", { credential: clone }).expect(401);
    }
    await client.signIn(enrolled.authenticator); // the genuine one, counter 3
  });

  it("logs security events without tokens, secrets or challenges", async () => {
    const log = vi.spyOn(Logger.prototype, "log");
    const warn = vi.spyOn(Logger.prototype, "warn");
    try {
      const enrolled = await enrolNewAdmin(client, db);
      const options = await client.signInOptions();
      const credential = enrolled.authenticator.authenticate(options);
      const response = await client.post("/sign-in/verify", { credential }).expect(200);
      await client.post("/sign-in/verify", { credential }).expect(401);

      const messages = [...log.mock.calls, ...warn.mock.calls].map((call) => String(call[0]));
      expect(messages.some((m) => m.startsWith("sign-in succeeded"))).toBe(true);
      expect(messages.some((m) => m.startsWith("sign-in failed reason=challenge_invalid"))).toBe(
        true,
      );
      expect(messages.some((m) => m.startsWith("passkey added by enrolment link"))).toBe(true);
      const secrets = [
        options.challenge,
        tokenOf(enrolled.cookie),
        tokenOf(sessionCookieOf(response.headers)),
        parseToken(tokenOf(enrolled.cookie))?.secret ?? "",
      ];
      for (const message of messages) {
        for (const secret of secrets) expect(message).not.toContain(secret);
      }
    } finally {
      log.mockRestore();
      warn.mockRestore();
    }
  });
});

describe("sessions", () => {
  it("refuses a forged token: a real session id with a wrong secret", async () => {
    const enrolled = await enrolNewAdmin(client, db);
    const parsed = parseToken(tokenOf(enrolled.cookie));
    const forged = `__Host-kg_admin=${parsed?.id}.${"A".repeat(43)}`;
    await client.get("/me", forged).expect(401);
    // The genuine session is untouched.
    await client.get("/me", enrolled.cookie).expect(200);
  });

  it("ends an expired session and deletes it", async () => {
    const enrolled = await enrolNewAdmin(client, db);
    const session = await sessionRow(enrolled.cookie);
    await db
      .update(adminSessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(adminSessions.id, session?.id ?? ""));
    const response = await client.get("/me", enrolled.cookie).expect(401);
    expect(setCookies(response.headers)[0]).toMatch(/^__Host-kg_admin=; /);
    expect(await sessionRow(enrolled.cookie)).toBeUndefined();
  });

  it("is not extended in its first half", async () => {
    const enrolled = await enrolNewAdmin(client, db);
    const session = await sessionRow(enrolled.cookie);
    const expiresAt = new Date(Date.now() + 20 * DAY_MS);
    await db
      .update(adminSessions)
      .set({ expiresAt })
      .where(eq(adminSessions.id, session?.id ?? ""));
    const response = await client.get("/me", enrolled.cookie).expect(200);
    expect(setCookies(response.headers)).toEqual([]);
    expect((await sessionRow(enrolled.cookie))?.expiresAt).toEqual(expiresAt);
  });

  it("is extended to 30 days when used in its second half", async () => {
    const enrolled = await enrolNewAdmin(client, db);
    const session = await sessionRow(enrolled.cookie);
    await db
      .update(adminSessions)
      .set({ expiresAt: new Date(Date.now() + 10 * DAY_MS) })
      .where(eq(adminSessions.id, session?.id ?? ""));

    const before = Date.now();
    const response = await client.get("/me", enrolled.cookie).expect(200);
    const [cookie] = setCookies(response.headers);
    expect(`${cookie?.split(";")[0]}`).toBe(enrolled.cookie);
    expect(cookie).toContain("Max-Age=2592000");
    const extended = (await sessionRow(enrolled.cookie))?.expiresAt.getTime() ?? 0;
    expect(extended).toBeGreaterThanOrEqual(before + 30 * DAY_MS - 1000);
    expect((response.body as AdminMeResponse).session.expiresAt).toBe(
      new Date(extended).toISOString(),
    );
  });

  it("signs out: the session is deleted and the cookie cleared", async () => {
    const enrolled = await enrolNewAdmin(client, db);
    const response = await client.post("/sign-out", undefined, enrolled.cookie).expect(204);
    expect(setCookies(response.headers)[0]).toMatch(/^__Host-kg_admin=; /);
    expect(await sessionRow(enrolled.cookie)).toBeUndefined();
    await client.get("/me", enrolled.cookie).expect(401);
  });

  it("signs out everywhere: every session of the admin, and only of that admin", async () => {
    const enrolled = await enrolNewAdmin(client, db);
    const otherDevice = await client.signIn(enrolled.authenticator);
    const someoneElse = await enrolNewAdmin(client, db);

    await client.post("/sign-out-everywhere", undefined, otherDevice).expect(204);
    await client.get("/me", enrolled.cookie).expect(401);
    await client.get("/me", otherDevice).expect(401);
    await client.get("/me", someoneElse.cookie).expect(200);
  });
});
