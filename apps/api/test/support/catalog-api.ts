// The running API with a signed-in admin, for the catalog tests (#54).
import type { AdminProduct, ProblemDetails } from "@knopagift/contracts";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { eq } from "drizzle-orm";
import { Pool } from "pg";
import request from "supertest";
import { expect } from "vitest";
import { parseToken } from "../../src/admin-auth/tokens";
import { addPrimaryImage } from "./catalog-fixtures";
import { BackgroundTasks } from "../../src/background/background-tasks";
import type { StorefrontRevalidator } from "../../src/catalog/storefront-revalidator";
import { createDatabase } from "../../src/db/database";
import type { Database } from "../../src/db/database.tokens";
import { adminSessions } from "../../src/db/schema";
import {
  ADMIN_ORIGIN,
  AdminClient,
  enrolNewAdmin,
  tokenOf,
  type EnrolledAdmin,
} from "./admin-auth-helpers";
import { RELAXED_RATE_LIMITS, createTestApp, server } from "./test-app";
import { createTestDatabase, type TestDatabase } from "./test-database";

type Method = "get" | "post" | "put" | "patch" | "delete";

export const UNKNOWN_ID = "0193f7a0-0000-7000-8000-000000000001";

export class CatalogApi {
  private constructor(
    readonly app: NestExpressApplication,
    readonly db: Database,
    readonly admin: EnrolledAdmin,
    private readonly calls: string[][],
    private readonly pool: Pool,
    private readonly database: TestDatabase,
  ) {}

  static async start(env: NodeJS.ProcessEnv = {}): Promise<CatalogApi> {
    const database = await createTestDatabase({ migrate: true });
    const pool = new Pool({ connectionString: database.url });
    const db = createDatabase(pool);
    const calls: string[][] = [];
    const storefrontRevalidator: StorefrontRevalidator = {
      revalidate: (tags) => {
        calls.push([...tags]);
        return Promise.resolve();
      },
    };
    const app = await createTestApp(
      { NODE_ENV: "test", DATABASE_URL: database.url, ADMIN_ORIGIN, ...env },
      { adminAuthRateLimits: RELAXED_RATE_LIMITS, storefrontRevalidator },
    );
    const admin = await enrolNewAdmin(new AdminClient(app), db);
    return new CatalogApi(app, db, admin, calls, pool, database);
  }

  async stop(): Promise<void> {
    await this.app.close();
    await this.pool.end();
    await this.database.drop();
  }

  /** Sends a request as the admin and returns the body of the expected answer. */
  async send<T>(method: Method, path: string, status: number, body?: object): Promise<T> {
    const call = request(server(this.app))
      [method](`/v1/admin${path}`)
      .set("Origin", ADMIN_ORIGIN)
      .set("Cookie", this.admin.cookie);
    const response = await (body ? call.send(body) : call);
    expect(response.status, `${method} ${path}: ${response.text}`).toBe(status);
    return response.body as T;
  }

  /** Expects a problem with this status and code; returns it. */
  async refuse(
    method: Method,
    path: string,
    status: number,
    code: string,
    body?: object,
  ): Promise<ProblemDetails> {
    const problem = await this.send<ProblemDetails>(method, path, status, body);
    expect(problem).toMatchObject({ status, code });
    return problem;
  }

  /** Runs `action` and returns the cache tags it emitted (none: an empty list). */
  async tagsOf(action: () => Promise<unknown>): Promise<string[]> {
    const tasks = this.app.get(BackgroundTasks);
    await tasks.idle();
    this.calls.length = 0;
    await action();
    await tasks.idle();
    expect(this.calls.length).toBeLessThanOrEqual(1);
    return this.calls[0] ?? [];
  }

  /** Moves the last passkey confirmation out of the 10-minute window while `action` runs. */
  async withoutStepUp(action: () => Promise<unknown>): Promise<void> {
    const session = eq(adminSessions.id, parseToken(tokenOf(this.admin.cookie))?.id ?? "");
    const past = new Date(Date.now() - 11 * 60_000);
    await this.db.update(adminSessions).set({ stepUpAt: past }).where(session);
    try {
      await action();
    } finally {
      await this.db.update(adminSessions).set({ stepUpAt: new Date() }).where(session);
    }
  }

  /** A product that follows the publishing rules, still a draft. */
  async completeDraft(overrides: object = {}): Promise<AdminProduct> {
    const categoryId = await this.categoryId();
    const product = await this.send<AdminProduct>("post", "/products", 201, {
      availability: "in_stock",
      categoryId,
      translations: { pl: { name: uniqueName("Test product") } },
      variants: [{ price: { amount: 100, currency: "PLN" } }],
      ...overrides,
    });
    await addPrimaryImage(this.db, product.id);
    return product;
  }

  async published(overrides: object = {}): Promise<AdminProduct> {
    return this.act(await this.completeDraft(overrides), "publish");
  }

  async act(
    product: AdminProduct,
    action: "publish" | "hide" | "archive" | "restore",
  ): Promise<AdminProduct> {
    return this.send("post", `/products/${product.id}/${action}`, 200, {
      version: product.version,
    });
  }

  async adjust(product: AdminProduct, delta: number, index = 0): Promise<void> {
    await this.send("post", `${variantPath(product, index)}/stock-adjustments`, 201, {
      delta,
      note: "Test recount",
    });
  }

  async categoryId(parentId?: string): Promise<string> {
    const category = await this.send<{ id: string }>("post", "/categories", 201, {
      parentId,
      translations: { pl: { name: uniqueName("Test category") } },
    });
    return category.id;
  }

  async collectionId(): Promise<string> {
    const collection = await this.send<{ id: string }>("post", "/collections", 201, {
      translations: { pl: { name: uniqueName("Test collection") } },
    });
    return collection.id;
  }
}

let count = 0;

/** A clearly fake name (CLAUDE.md, rule 8) whose slug is its lower-case form with hyphens. */
export function uniqueName(prefix: string): string {
  count += 1;
  return `${prefix} ${count}`;
}

export function variantPath(product: AdminProduct, index = 0): string {
  return `/products/${product.id}/variants/${variantId(product, index)}`;
}

export function variantId(product: AdminProduct, index = 0): string {
  const variant = product.variants[index];
  if (!variant) throw new Error(`The product has no variant ${index}`);
  return variant.id;
}
