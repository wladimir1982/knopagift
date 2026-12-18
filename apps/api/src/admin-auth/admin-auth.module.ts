import { Module, type DynamicModule } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerModule } from "@nestjs/throttler";
import { AdminAuthController } from "./admin-auth.controller";
import { AdminAuthGuard } from "./admin-auth.guard";
import { ADMIN_AUTH_OPTIONS, type AdminAuthOptions } from "./admin-auth.options";
import { AdminAuthService } from "./admin-auth.service";
import { AdminMailer } from "./admin-mailer";
import { AdminPasskeysController } from "./admin-passkeys.controller";
import { AdminSessionsService } from "./admin-sessions.service";
import { throttlerOptions } from "./rate-limit";

/**
 * Admin sign-in (ADR-0006). Registers AdminAuthGuard globally: it protects every /v1/admin route
 * of every module, so a new admin controller is behind a session without doing anything.
 */
@Module({})
export class AdminAuthModule {
  static forRoot(options: AdminAuthOptions): DynamicModule {
    return {
      module: AdminAuthModule,
      imports: [ThrottlerModule.forRoot(throttlerOptions(options.rateLimits))],
      controllers: [AdminAuthController, AdminPasskeysController],
      providers: [
        { provide: ADMIN_AUTH_OPTIONS, useValue: options },
        AdminSessionsService,
        AdminMailer,
        AdminAuthService,
        { provide: APP_GUARD, useClass: AdminAuthGuard },
      ],
    };
  }
}
