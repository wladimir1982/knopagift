// Drives the admin auth API like the admin app would: options → authenticator → verify.
import type {
  AdminMeResponse,
  PasskeyCreationOptions,
  PasskeyRequestOptions,
} from "@knopagift/contracts";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { createAdmin, issueEnrolmentToken } from "../../src/admin-auth/enrolment";
import type { Database } from "../../src/db/database.tokens";
import { server } from "./test-app";
import { VirtualAuthenticator, type AuthenticatorOptions } from "./virtual-authenticator";

export const ADMIN_ORIGIN = "http://localhost:5173";

let adminCount = 0;

/** A unique, clearly fake e-mail. */
export function fakeEmail(): string {
  adminCount += 1;
  return `admin-${adminCount}-${Date.now()}@example.test`;
}

export class AdminClient {
  constructor(readonly app: NestExpressApplication) {}

  post(path: string, body?: object, cookie?: string) {
    const call = request(server(this.app))
      .post(`/v1/admin/auth${path}`)
      .set("Origin", ADMIN_ORIGIN);
    if (cookie) void call.set("Cookie", cookie);
    return body === undefined ? call : call.send(body);
  }

  get(path: string, cookie?: string) {
    const call = request(server(this.app)).get(`/v1/admin/auth${path}`);
    if (cookie) void call.set("Cookie", cookie);
    return call;
  }

  patch(path: string, body: object, cookie: string) {
    return request(server(this.app))
      .patch(`/v1/admin/auth${path}`)
      .set("Origin", ADMIN_ORIGIN)
      .set("Cookie", cookie)
      .send(body);
  }

  delete(path: string, cookie: string) {
    return request(server(this.app))
      .delete(`/v1/admin/auth${path}`)
      .set("Origin", ADMIN_ORIGIN)
      .set("Cookie", cookie);
  }

  async enrolmentOptions(token: string): Promise<PasskeyCreationOptions> {
    const response = await this.post("/enrolment/options", { token }).expect(200);
    return response.body as PasskeyCreationOptions;
  }

  async signInOptions(): Promise<PasskeyRequestOptions> {
    const response = await this.post("/sign-in/options").expect(200);
    return response.body as PasskeyRequestOptions;
  }

  async stepUpOptions(cookie: string): Promise<PasskeyRequestOptions> {
    const response = await this.post("/step-up/options", undefined, cookie).expect(200);
    return response.body as PasskeyRequestOptions;
  }

  /** Signs in with the authenticator's first passkey; returns the new session cookie. */
  async signIn(authenticator: VirtualAuthenticator): Promise<string> {
    const credential = authenticator.authenticate(await this.signInOptions());
    const response = await this.post("/sign-in/verify", { credential }).expect(200);
    return sessionCookieOf(response.headers);
  }

  async stepUp(authenticator: VirtualAuthenticator, cookie: string): Promise<void> {
    const credential = authenticator.authenticate(await this.stepUpOptions(cookie));
    await this.post("/step-up/verify", { credential }, cookie).expect(200);
  }
}

export interface EnrolledAdmin {
  adminId: string;
  email: string;
  authenticator: VirtualAuthenticator;
  /** `Cookie` header value of the session the enrolment started. */
  cookie: string;
  me: AdminMeResponse;
}

/** Creates an admin, as the CLI does, and enrols one passkey with the link. */
export async function enrolNewAdmin(
  client: AdminClient,
  db: Database,
  authenticatorOptions: Partial<AuthenticatorOptions> = {},
): Promise<EnrolledAdmin> {
  const email = fakeEmail();
  const admin = await createAdmin(db, { email, displayName: "Test Admin" });
  const { token } = await issueEnrolmentToken(db, admin.id, new Date());
  const authenticator = new VirtualAuthenticator({ origin: ADMIN_ORIGIN, ...authenticatorOptions });
  const credential = authenticator.register(await client.enrolmentOptions(token));
  const response = await client
    .post("/enrolment/verify", { token, label: "Phone", credential })
    .expect(200);
  return {
    adminId: admin.id,
    email,
    authenticator,
    cookie: sessionCookieOf(response.headers),
    me: response.body as AdminMeResponse,
  };
}

/** All Set-Cookie headers of a response. */
export function setCookies(headers: Record<string, unknown>): string[] {
  const value = headers["set-cookie"];
  return Array.isArray(value) ? (value as string[]) : [];
}

/** The `Cookie` header that sends back the session cookie a response set. */
export function sessionCookieOf(headers: Record<string, unknown>): string {
  const cookie = setCookies(headers).find((header) => header.startsWith("__Host-kg_admin="));
  const value = cookie?.slice("__Host-kg_admin=".length).split(";")[0];
  if (!value) throw new Error("The response set no session cookie");
  return `__Host-kg_admin=${value}`;
}

/** The token inside a `Cookie` header from sessionCookieOf(). */
export function tokenOf(cookie: string): string {
  return cookie.slice("__Host-kg_admin=".length);
}
