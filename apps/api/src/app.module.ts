import { Module, type DynamicModule } from "@nestjs/common";
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from "@nestjs/core";
import { ZodSerializerInterceptor, ZodValidationPipe } from "nestjs-zod";
import { AdminAuthModule } from "./admin-auth/admin-auth.module";
import { DEFAULT_RATE_LIMITS, type AdminAuthRateLimits } from "./admin-auth/admin-auth.options";
import type { ApiConfig } from "./config";
import { DatabaseModule } from "./db/database.module";
import { HealthModule } from "./health/health.module";
import { ProblemDetailsFilter } from "./http/problem";

export interface AppModuleOptions {
  config: Pick<ApiConfig, "databaseUrl" | "adminOrigins" | "adminRpId">;
  /** Tests raise these; the defaults are in admin-auth.options.ts. */
  adminAuthRateLimits?: AdminAuthRateLimits;
}

@Module({})
export class AppModule {
  static forRoot({ config, adminAuthRateLimits }: AppModuleOptions): DynamicModule {
    return {
      module: AppModule,
      imports: [
        // The pool connects on the first query, not here.
        DatabaseModule.forRoot({ url: config.databaseUrl }),
        HealthModule,
        AdminAuthModule.forRoot({
          origins: config.adminOrigins,
          rpId: config.adminRpId,
          rateLimits: adminAuthRateLimits ?? DEFAULT_RATE_LIMITS,
        }),
      ],
      providers: [
        { provide: APP_PIPE, useClass: ZodValidationPipe },
        { provide: APP_INTERCEPTOR, useClass: ZodSerializerInterceptor },
        { provide: APP_FILTER, useClass: ProblemDetailsFilter },
      ],
    };
  }
}
