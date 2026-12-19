// The API as the tests run it: the same module, options and configuration as src/main.ts.
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import type { App } from "supertest/types";
import type { AdminAuthRateLimits, AdminMailLimits } from "../../src/admin-auth/admin-auth.options";
import { AppModule } from "../../src/app.module";
import type { StorefrontRevalidator } from "../../src/catalog/storefront-revalidator";
import { loadConfig } from "../../src/config";
import { APP_OPTIONS, configureApp } from "../../src/configure-app";
import type { MailSender } from "../../src/mail/mail-sender";

export interface TestAppOptions {
  adminAuthRateLimits?: AdminAuthRateLimits;
  adminMailLimits?: AdminMailLimits;
  /** Records mail instead of writing it to the log. */
  mailSender?: MailSender;
  /** Records cache tags instead of writing them to the log. */
  storefrontRevalidator?: StorefrontRevalidator;
  /** Keep Nest's logger (security events), e.g. to assert on what is logged. */
  logger?: boolean;
}

/** Rate limits that tests making many sign-ins never reach. */
export const RELAXED_RATE_LIMITS: AdminAuthRateLimits = {
  ip: { limit: 10_000, ttlMs: 60_000 },
  account: { limit: 10_000, ttlMs: 60_000 },
};

export async function createTestApp(
  env: NodeJS.ProcessEnv,
  options: TestAppOptions = {},
): Promise<NestExpressApplication> {
  const config = loadConfig(env);
  const moduleRef = await Test.createTestingModule({
    imports: [
      AppModule.forRoot({
        config,
        ...(options.adminAuthRateLimits
          ? { adminAuthRateLimits: options.adminAuthRateLimits }
          : {}),
        ...(options.adminMailLimits ? { adminMailLimits: options.adminMailLimits } : {}),
        ...(options.mailSender ? { mailSender: options.mailSender } : {}),
        ...(options.storefrontRevalidator
          ? { storefrontRevalidator: options.storefrontRevalidator }
          : {}),
      }),
    ],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({
    ...APP_OPTIONS,
    ...(options.logger ? {} : { logger: false }),
  });
  configureApp(app, config);
  await app.init();
  return app;
}

/** Mail limits that tests sending many codes never reach. */
export const RELAXED_MAIL_LIMITS: AdminMailLimits = {
  codesPerAddress: { limit: 10_000, windowMs: 60_000 },
  overall: { limit: 10_000, windowMs: 60_000 },
};

/** Nest types the HTTP server as any; supertest needs its App type. */
export function server(app: INestApplication): App {
  return app.getHttpServer() as App;
}
