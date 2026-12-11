// /v1/admin/auth/passkeys: the signed-in admin's passkeys (ADR-0006, admins, rule 2). Adding and
// removing one needs a passkey confirmation within the last 10 minutes (step-up).
import {
  AdminPasskeyListResponseSchema,
  AdminPasskeyRegistrationVerifyRequestSchema,
  AdminPasskeySchema,
  PasskeyCreationOptionsSchema,
  RenameAdminPasskeyRequestSchema,
  type AdminPasskey,
  type AdminPasskeyListResponse,
  type PasskeyCreationOptions,
} from "@knopagift/contracts";
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from "@nestjs/common";
import { ApiNoContentResponse, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { ZodResponse, createZodDto } from "nestjs-zod";
import { ApiProblems } from "../http/problem-openapi";
import { AdminAuthService } from "./admin-auth.service";
import { CurrentAdminSession, type AdminSession } from "./admin-session";
import { RateLimited, sessionAccount } from "./rate-limit";
import { requestContext } from "./request-context";

class PasskeyListResponseDto extends createZodDto(AdminPasskeyListResponseSchema) {}
class PasskeyDto extends createZodDto(AdminPasskeySchema) {}
class PasskeyCreationOptionsDto extends createZodDto(PasskeyCreationOptionsSchema) {}
class PasskeyRegistrationRequestDto extends createZodDto(
  AdminPasskeyRegistrationVerifyRequestSchema,
) {}
class RenamePasskeyRequestDto extends createZodDto(RenameAdminPasskeyRequestSchema) {}

@ApiTags("admin")
@ApiProblems(401, 403, 429)
@Controller("admin/auth/passkeys")
export class AdminPasskeysController {
  constructor(private readonly auth: AdminAuthService) {}

  @Get()
  @ZodResponse({ status: 200, type: PasskeyListResponseDto, description: "The admin's passkeys." })
  async list(@CurrentAdminSession() session: AdminSession): Promise<AdminPasskeyListResponse> {
    return { items: await this.auth.listPasskeys(session.adminId) };
  }

  /** Options for adding another passkey; needs a recent step-up. */
  @Post("registration/options")
  @HttpCode(HttpStatus.OK)
  @RateLimited(sessionAccount)
  @ZodResponse({ status: 200, type: PasskeyCreationOptionsDto, description: "WebAuthn options." })
  registrationOptions(
    @CurrentAdminSession() session: AdminSession,
  ): Promise<PasskeyCreationOptions> {
    return this.auth.registrationOptions(session, new Date());
  }

  /** Adds the passkey; needs a recent step-up. */
  @Post("registration/verify")
  @RateLimited(sessionAccount)
  @ZodResponse({ status: 201, type: PasskeyDto, description: "The new passkey." })
  @ApiProblems(400)
  register(
    @CurrentAdminSession() session: AdminSession,
    @Body() body: PasskeyRegistrationRequestDto,
    @Req() request: Request,
  ): Promise<AdminPasskey> {
    return this.auth.registerPasskey(session, body, requestContext(request), new Date());
  }

  @Patch(":id")
  @ZodResponse({ status: 200, type: PasskeyDto, description: "The renamed passkey." })
  @ApiProblems(400, 404)
  rename(
    @CurrentAdminSession() session: AdminSession,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: RenamePasskeyRequestDto,
  ): Promise<AdminPasskey> {
    return this.auth.renamePasskey(session.adminId, id, body.label);
  }

  /** Removes a passkey; needs a recent step-up, and the last passkey cannot be removed. */
  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: "Removed." })
  @ApiProblems(400, 404, 409)
  async remove(
    @CurrentAdminSession() session: AdminSession,
    @Param("id", ParseUUIDPipe) id: string,
    @Req() request: Request,
  ): Promise<void> {
    await this.auth.removePasskey(session, id, requestContext(request), new Date());
  }
}
