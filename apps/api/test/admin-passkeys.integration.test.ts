// Step-up, passkey management, rate limits and the admin CLI (ADR-0006, #50) against a real
// PostgreSQL 18 and a software authenticator.
import type {
  AdminPasskey,
  AdminPasskeyListResponse,
  AdminStepUpResponse,
  PasskeyCreationOptions,
} from "@knopagift/contracts";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { eq } from "drizzle-orm";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AdminExistsError, createAdmin, issueEnrolmentToken } from "../src/admin-auth/enrolment";
import { parseToken } from "../src/admin-auth/tokens";
import { UsageError, runAdminCommand } from "../src/cli/admin-cli";
import { createDatabase } from "../src/db/database";
import type { Database } from "../src/db/database.tokens";
import { adminEnrolmentTokens, adminSessions } from "../src/db/schema";
import {
  ADMIN_ORIGIN,
  AdminClient,
  enrolNewAdmin,
  fakeEmail,
  sessionCookieOf,
  tokenOf,
  type EnrolledAdmin,
} from "./support/admin-auth-helpers";
import { RELAXED_RATE_LIMITS, createTestApp } from "./support/test-app";
import { createTestDatabase, type TestDatabase } from "./support/test-database";
import { VirtualAuthenticator } from "./support/virtual-authenticator";

let database: TestDatabase;
let pool: Pool;
let db: Database;
let app: NestExpressApplication;
let client: AdminClient;

function codeOf(body: unknown): string | undefined {
  return (body as { code?: string }).code;
}

/** Moves the session's last passkey confirmation into the past. */
async function ageStepUp(admin: EnrolledAdmin, minutes: number): Promise<void> {
  const id = parseToken(tokenOf(admin.cookie))?.id ?? "";
  await db
    .update(adminSessions)
    .set({ stepUpAt: new Date(Date.now() - minutes * 60_000) })
    .where(eq(adminSessions.id, id));
}

async function passkeysOf(cookie: string): Promise<AdminPasskey[]> {
  const response = await client.get("/passkeys", cookie).expect(200);
  return (response.body as AdminPasskeyListResponse).items;
}

/** Adds a passkey from the signed-in session (the session must have a recent step-up). */
async function addPasskey(admin: EnrolledAdmin, authenticator: VirtualAuthenticator) {
  const options = await client
    .post("/passkeys/registration/options", undefined, admin.cookie)
    .expect(200);
  const credential = authenticator.register(options.body as PasskeyCreationOptions);
  return client
    .post("/passkeys/registration/verify", { credential, label: "Laptop" }, admin.cookie)
    .expect(201);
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

describe("step-up", () => {
  it("is fresh right after sign-in, then expires after 10 minutes", async () => {
    const admin = await enrolNewAdmin(client, db);
    const laptop = new VirtualAuthenticator({ origin: ADMIN_ORIGIN });
    await addPasskey(admin, laptop);

    // Options asked while the step-up was fresh, verified after it expired.
    const options = await client
      .post("/passkeys/registration/options", undefined, admin.cookie)
      .expect(200);
    await ageStepUp(admin, 11);
    const credential = new VirtualAuthenticator({ origin: ADMIN_ORIGIN }).register(
      options.body as PasskeyCreationOptions,
    );
    const late = await client
      .post("/passkeys/registration/verify", { credential, label: "Laptop" }, admin.cookie)
      .expect(403);
    expect(codeOf(late.body)).toBe("step_up_required");
    const refused = await client
      .post("/passkeys/registration/options", undefined, admin.cookie)
      .expect(403);
    expect(codeOf(refused.body)).toBe("step_up_required");
  });

  it("confirms with a passkey of the signed-in admin, for 10 minutes", async () => {
    const admin = await enrolNewAdmin(client, db);
    await ageStepUp(admin, 11);
    const options = await client.stepUpOptions(admin.cookie);
    expect(options.userVerification).toBe("required");
    expect(options.allowCredentials?.map((c) => c.id)).toEqual(
      admin.authenticator.credentials.map((c) => c.id),
    );

    const before = Date.now();
    const response = await client
      .post(
        "/step-up/verify",
        { credential: admin.authenticator.authenticate(options) },
        admin.cookie,
      )
      .expect(200);
    const validUntil = Date.parse((response.body as AdminStepUpResponse).stepUpValidUntil);
    expect(validUntil).toBeGreaterThanOrEqual(before + 10 * 60_000 - 1000);
    expect(validUntil).toBeLessThanOrEqual(Date.now() + 10 * 60_000);
    await addPasskey(admin, new VirtualAuthenticator({ origin: ADMIN_ORIGIN }));
  });

  it("refuses another admin's passkey", async () => {
    const admin = await enrolNewAdmin(client, db);
    const other = await enrolNewAdmin(client, db);
    await ageStepUp(admin, 11);
    const options = await client.stepUpOptions(admin.cookie);
    const credential = other.authenticator.authenticate({ ...options, allowCredentials: [] });
    const response = await client.post("/step-up/verify", { credential }, admin.cookie).expect(403);
    expect(codeOf(response.body)).toBe("step_up_failed");
  });

  it("binds the challenge to the session that asked for it", async () => {
    const admin = await enrolNewAdmin(client, db);
    const otherSession = await client.signIn(admin.authenticator);
    const options = await client.stepUpOptions(admin.cookie);
    const credential = admin.authenticator.authenticate(options);
    // Same admin, same passkey, but another session.
    await client.post("/step-up/verify", { credential }, otherSession).expect(403);
    // The challenge is spent now, even for the session that asked.
    await client.post("/step-up/verify", { credential }, admin.cookie).expect(403);
  });

  it("refuses a sign-in challenge", async () => {
    const admin = await enrolNewAdmin(client, db);
    const signIn = await client.signInOptions();
    const credential = admin.authenticator.authenticate(await client.stepUpOptions(admin.cookie), {
      challenge: signIn.challenge,
    });
    await client.post("/step-up/verify", { credential }, admin.cookie).expect(403);
  });
});

describe("passkeys", () => {
  it("lists, adds and renames the admin's passkeys", async () => {
    const admin = await enrolNewAdmin(client, db);
    const added = await addPasskey(admin, new VirtualAuthenticator({ origin: ADMIN_ORIGIN }));
    expect(added.body).toMatchObject({ label: "Laptop", backedUp: true, lastUsedAt: null });

    const passkeys = await passkeysOf(admin.cookie);
    expect(passkeys.map((p) => p.label)).toEqual(["Phone", "Laptop"]);

    const renamed = await client
      .patch(`/passkeys/${passkeys[0]?.id}`, { label: " Phone " }, admin.cookie)
      .expect(200);
    expect((renamed.body as AdminPasskey).label).toBe("Phone");
  });

  it("lets the new passkey sign in", async () => {
    const admin = await enrolNewAdmin(client, db);
    const laptop = new VirtualAuthenticator({ origin: ADMIN_ORIGIN });
    await addPasskey(admin, laptop);
    await client.signIn(laptop);
  });

  it("never enrols the same authenticator twice", async () => {
    const admin = await enrolNewAdmin(client, db);
    const options = await client.post("/passkeys/registration/options", undefined, admin.cookie);
    const excluded = (options.body as { excludeCredentials: { id: string }[] }).excludeCredentials;
    expect(excluded.map((c) => c.id)).toEqual(admin.authenticator.credentials.map((c) => c.id));
  });

  it("removes a passkey after a step-up, but never the last one", async () => {
    const admin = await enrolNewAdmin(client, db);
    await addPasskey(admin, new VirtualAuthenticator({ origin: ADMIN_ORIGIN }));
    const [first, second] = await passkeysOf(admin.cookie);

    await ageStepUp(admin, 11);
    const noStepUp = await client.delete(`/passkeys/${second?.id}`, admin.cookie).expect(403);
    expect(codeOf(noStepUp.body)).toBe("step_up_required");

    await client.stepUp(admin.authenticator, admin.cookie);
    await client.delete(`/passkeys/${second?.id}`, admin.cookie).expect(204);
    const last = await client.delete(`/passkeys/${first?.id}`, admin.cookie).expect(409);
    expect(codeOf(last.body)).toBe("last_passkey");
    expect(await passkeysOf(admin.cookie)).toHaveLength(1);
  });

  it("removes the last two passkeys concurrently without losing both", async () => {
    const admin = await enrolNewAdmin(client, db);
    await addPasskey(admin, new VirtualAuthenticator({ origin: ADMIN_ORIGIN }));
    const [first, second] = await passkeysOf(admin.cookie);
    const results = await Promise.all([
      client.delete(`/passkeys/${first?.id}`, admin.cookie),
      client.delete(`/passkeys/${second?.id}`, admin.cookie),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([204, 409]);
    expect(await passkeysOf(admin.cookie)).toHaveLength(1);
  });

  it("never touches another admin's passkeys", async () => {
    const admin = await enrolNewAdmin(client, db);
    const other = await enrolNewAdmin(client, db);
    const [othersPasskey] = await passkeysOf(other.cookie);
    await client
      .patch(`/passkeys/${othersPasskey?.id}`, { label: "Mine now" }, admin.cookie)
      .expect(404);
    await client.delete(`/passkeys/${othersPasskey?.id}`, admin.cookie).expect(404);
    expect((await passkeysOf(other.cookie))[0]?.label).toBe("Phone");
  });
});

describe("rate limits", () => {
  let limited: NestExpressApplication;
  let limitedClient: AdminClient;

  beforeAll(async () => {
    limited = await createTestApp(
      { NODE_ENV: "test", DATABASE_URL: database.url, ADMIN_ORIGIN },
      {
        adminAuthRateLimits: {
          ip: { limit: 3, ttlMs: 60_000 },
          account: { limit: 2, ttlMs: 60_000 },
        },
      },
    );
    limitedClient = new AdminClient(limited);
  });

  afterAll(async () => {
    await limited.close();
  });

  it("limits sign-in per IP address", async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await limitedClient.post("/sign-in/options").expect(200);
    }
    const response = await limitedClient.post("/sign-in/options").expect(429);
    expect(codeOf(response.body)).toBe("rate_limited");
    expect(response.headers["content-type"]).toMatch(/^application\/problem\+json/);
    expect(response.headers["retry-after-ip"]).toBeDefined();
  });

  it("ignores a spoofed X-Forwarded-For without TRUST_PROXY", async () => {
    // Runs after the per-IP test: this client's sign-in/options bucket is full.
    for (const forwarded of ["203.0.113.7", "198.51.100.1, 203.0.113.8"]) {
      await limitedClient.post("/sign-in/options").set("X-Forwarded-For", forwarded).expect(429);
    }
  });

  it("limits enrolment per link", async () => {
    const admin = await createAdmin(db, { email: fakeEmail(), displayName: "Test Admin" });
    const { token } = await issueEnrolmentToken(db, admin.id, new Date());
    const attempts = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      attempts.push(await limitedClient.post("/enrolment/options", { token }));
    }
    expect(attempts.map((r) => r.status)).toEqual([200, 200, 429]);
    expect(attempts[2]?.headers["retry-after-account"]).toBeDefined();
  });

  it("limits step-up per admin", async () => {
    const admin = await enrolNewAdmin(client, db);
    const attempts = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      attempts.push(await limitedClient.post("/step-up/options", undefined, admin.cookie));
    }
    expect(attempts.map((r) => r.status)).toEqual([200, 200, 429]);
    expect(attempts[2]?.headers["retry-after-account"]).toBeDefined();
  });

  it("limits sign-in per passkey", async () => {
    const admin = await enrolNewAdmin(client, db);
    // Valid options from the relaxed app; the limited app counts verify requests per credential.
    const attempts = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const credential = admin.authenticator.authenticate(await client.signInOptions());
      attempts.push(await limitedClient.post("/sign-in/verify", { credential }));
    }
    expect(attempts.map((r) => r.status)).toEqual([200, 200, 429]);
    expect(attempts[2]?.headers["retry-after-account"]).toBeDefined();
  });
});

describe("admin CLI", () => {
  it("creates an admin and prints a one-time link that enrols a passkey", async () => {
    const result = await runAdminCommand(
      db,
      { command: "create", email: `  ${fakeEmail().toUpperCase()} `, displayName: "Anna" },
      { adminOrigin: ADMIN_ORIGIN, now: new Date() },
    );
    const match = /^http:\/\/localhost:5173\/enrol#token=([0-9a-f-]{36}\.[A-Za-z0-9_-]{43})$/.exec(
      result.link,
    );
    expect(match).not.toBeNull();
    const token = match?.[1] ?? "";
    expect(result.expiresAt.getTime() - Date.now()).toBeGreaterThan(24 * 60 * 60 * 1000 - 5000);

    const authenticator = new VirtualAuthenticator({ origin: ADMIN_ORIGIN });
    const credential = authenticator.register(await client.enrolmentOptions(token));
    const response = await client
      .post("/enrolment/verify", { token, label: "Phone", credential })
      .expect(200);
    expect(sessionCookieOf(response.headers)).toMatch(/^__Host-kg_admin=/);
  });

  it("stores e-mails in lower case and refuses a second admin with the same one", async () => {
    const email = fakeEmail();
    await runAdminCommand(
      db,
      { command: "create", email: email.toUpperCase(), displayName: "Anna" },
      { adminOrigin: ADMIN_ORIGIN, now: new Date() },
    );
    await expect(
      runAdminCommand(
        db,
        { command: "create", email, displayName: "Anna again" },
        { adminOrigin: ADMIN_ORIGIN, now: new Date() },
      ),
    ).rejects.toBeInstanceOf(AdminExistsError);
  });

  it("issues a new link for an existing admin and revokes the old one", async () => {
    const email = fakeEmail();
    const created = await runAdminCommand(
      db,
      { command: "create", email, displayName: "Anna" },
      { adminOrigin: ADMIN_ORIGIN, now: new Date() },
    );
    const renewed = await runAdminCommand(
      db,
      { command: "enrol", email },
      { adminOrigin: ADMIN_ORIGIN, now: new Date() },
    );
    expect(renewed.adminId).toBe(created.adminId);
    const tokens = await db
      .select()
      .from(adminEnrolmentTokens)
      .where(eq(adminEnrolmentTokens.adminId, created.adminId));
    expect(tokens).toHaveLength(1);
    const oldToken = created.link.split("#token=")[1] ?? "";
    await client.post("/enrolment/options", { token: oldToken }).expect(400);
  });

  it("refuses to issue a link for an unknown admin", async () => {
    await expect(
      runAdminCommand(
        db,
        { command: "enrol", email: fakeEmail() },
        { adminOrigin: ADMIN_ORIGIN, now: new Date() },
      ),
    ).rejects.toBeInstanceOf(UsageError);
  });
});
