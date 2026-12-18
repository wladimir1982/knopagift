import { Module, type DynamicModule } from "@nestjs/common";
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from "@nestjs/core";
import { ZodSerializerInterceptor, ZodValidationPipe } from "nestjs-zod";
import { AdminAuthModule } from "./admin-auth/admin-auth.module";
import {
  DEFAULT_MAIL_LIMITS,
  DEFAULT_RATE_LIMITS,
  type AdminAuthRateLimits,
  type AdminMailLimits,
} from "./admin-auth/admin-auth.options";
import type { ApiConfig } from "./config";
import { DatabaseModule } from "./db/database.module";
import { HealthModule } from "./health/health.module";
import { ProblemDetailsFilter } from "./http/problem";
import { LogMailSender } from "./mail/log-mail-sender";
import type { MailSender } from "./mail/mail-sender";
import { MailModule } from "./mail/mail.module";

export interface AppModuleOptions {
  config: Pick<
    ApiConfig,
    "databaseUrl" | "adminOrigins" | "adminRpId" | "adminCodeSecret" | "isProduction"
  >;
  /** Tests raise these; the defaults are in admin-auth.options.ts. */
  adminAuthRateLimits?: AdminAuthRateLimits;
  adminMailLimits?: AdminMailLimits;
  /** Tests record mail; by default it is written to the log (no provider until after #20). */
  mailSender?: MailSender;
}

@Module({})
export class AppModule {
  static forRoot({
    config,
    adminAuthRateLimits,
    adminMailLimits,
    mailSender,
  }: AppModuleOptions): DynamicModule {
    return {
      module: AppModule,
      imports: [
        // The pool connects on the first query, not here.
        DatabaseModule.forRoot({ url: config.databaseUrl }),
        HealthModule,
        MailModule.forRoot({
          sender: mailSender ?? new LogMailSender({ isProduction: config.isProduction }),
        }),
        AdminAuthModule.forRoot({
          origins: config.adminOrigins,
          rpId: config.adminRpId,
          rateLimits: adminAuthRateLimits ?? DEFAULT_RATE_LIMITS,
          codeSecret: config.adminCodeSecret,
          mailLimits: adminMailLimits ?? DEFAULT_MAIL_LIMITS,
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
