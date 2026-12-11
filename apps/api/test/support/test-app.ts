// The API as the tests run it: the same module, options and configuration as src/main.ts.
import type { INestApplication } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import type { App } from "supertest/types";
import type { AdminAuthRateLimits } from "../../src/admin-auth/admin-auth.options";
import { AppModule } from "../../src/app.module";
import { loadConfig } from "../../src/config";
import { APP_OPTIONS, configureApp } from "../../src/configure-app";

export interface TestAppOptions {
  adminAuthRateLimits?: AdminAuthRateLimits;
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

/** Nest types the HTTP server as any; supertest needs its App type. */
export function server(app: INestApplication): App {
  return app.getHttpServer() as App;
}
