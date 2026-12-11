// /v1/admin/auth: enrolment, sign-in, step-up, sign-out and the current admin (ADR-0006, #50).
import {
  AdminEnrolmentOptionsRequestSchema,
  AdminEnrolmentVerifyRequestSchema,
  AdminMeResponseSchema,
  AdminPasskeyAssertionRequestSchema,
  AdminStepUpResponseSchema,
  PasskeyCreationOptionsSchema,
  PasskeyRequestOptionsSchema,
  type AdminMeResponse,
  type AdminStepUpResponse,
  type PasskeyCreationOptions,
  type PasskeyRequestOptions,
} from "@knopagift/contracts";
import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res } from "@nestjs/common";
import { ApiNoContentResponse, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { ZodResponse, createZodDto } from "nestjs-zod";
import { ApiProblems } from "../http/problem-openapi";
import { AdminAuthService, type SignedIn } from "./admin-auth.service";
import { PublicAdminRoute } from "./admin-routes";
import { CurrentAdminSession, type AdminSession } from "./admin-session";
import { requestContext } from "./request-context";
import { RateLimited, credentialAccount, enrolmentAccount, sessionAccount } from "./rate-limit";
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_COOKIE_FLAGS,
  sessionCookieOptions,
} from "./session-cookie";

class EnrolmentOptionsRequestDto extends createZodDto(AdminEnrolmentOptionsRequestSchema) {}
class EnrolmentVerifyRequestDto extends createZodDto(AdminEnrolmentVerifyRequestSchema) {}
class PasskeyAssertionRequestDto extends createZodDto(AdminPasskeyAssertionRequestSchema) {}
class PasskeyCreationOptionsDto extends createZodDto(PasskeyCreationOptionsSchema) {}
class PasskeyRequestOptionsDto extends createZodDto(PasskeyRequestOptionsSchema) {}
class AdminMeResponseDto extends createZodDto(AdminMeResponseSchema) {}
class AdminStepUpResponseDto extends createZodDto(AdminStepUpResponseSchema) {}

function setSessionCookie(response: Response, signedIn: SignedIn, now: Date): void {
  response.cookie(
    ADMIN_SESSION_COOKIE,
    signedIn.token,
    sessionCookieOptions(signedIn.session.expiresAt, now),
  );
}

function clearSessionCookie(response: Response): void {
  response.clearCookie(ADMIN_SESSION_COOKIE, ADMIN_SESSION_COOKIE_FLAGS);
}

@ApiTags("admin")
@ApiProblems(403, 429)
@Controller("admin/auth")
export class AdminAuthController {
  constructor(private readonly auth: AdminAuthService) {}

  /** Options for enrolling a passkey with a one-time enrolment link. */
  @Post("enrolment/options")
  @HttpCode(HttpStatus.OK)
  @PublicAdminRoute()
  @RateLimited(enrolmentAccount)
  @ZodResponse({ status: 200, type: PasskeyCreationOptionsDto, description: "WebAuthn options." })
  @ApiProblems(400)
  enrolmentOptions(
    @Body() body: EnrolmentOptionsRequestDto,
    @Req() request: Request,
  ): Promise<PasskeyCreationOptions> {
    return this.auth.enrolmentOptions(body.token, requestContext(request), new Date());
  }

  /** Enrols the passkey, uses the link up and signs the admin in (sets the session cookie). */
  @Post("enrolment/verify")
  @HttpCode(HttpStatus.OK)
  @PublicAdminRoute()
  @RateLimited(enrolmentAccount)
  @ZodResponse({ status: 200, type: AdminMeResponseDto, description: "Enrolled and signed in." })
  @ApiProblems(400)
  async enrol(
    @Body() body: EnrolmentVerifyRequestDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AdminMeResponse> {
    const now = new Date();
    const signedIn = await this.auth.enrol(body, requestContext(request), now);
    setSessionCookie(response, signedIn, now);
    return signedIn.me;
  }

  /** Options for signing in with a passkey; no e-mail is needed (discoverable credentials). */
  @Post("sign-in/options")
  @HttpCode(HttpStatus.OK)
  @PublicAdminRoute()
  @RateLimited()
  @ZodResponse({ status: 200, type: PasskeyRequestOptionsDto, description: "WebAuthn options." })
  signInOptions(): Promise<PasskeyRequestOptions> {
    return this.auth.signInOptions(new Date());
  }

  /** Verifies the passkey and starts a new session (sets the session cookie). */
  @Post("sign-in/verify")
  @HttpCode(HttpStatus.OK)
  @PublicAdminRoute()
  @RateLimited(credentialAccount)
  @ZodResponse({ status: 200, type: AdminMeResponseDto, description: "Signed in." })
  @ApiProblems(400, 401)
  async signIn(
    @Body() body: PasskeyAssertionRequestDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AdminMeResponse> {
    const now = new Date();
    const signedIn = await this.auth.signIn(body.credential, requestContext(request), now);
    setSessionCookie(response, signedIn, now);
    return signedIn.me;
  }

  /** Options for confirming with a passkey before a sensitive action (step-up). */
  @Post("step-up/options")
  @HttpCode(HttpStatus.OK)
  @RateLimited(sessionAccount)
  @ZodResponse({ status: 200, type: PasskeyRequestOptionsDto, description: "WebAuthn options." })
  @ApiProblems(401)
  stepUpOptions(@CurrentAdminSession() session: AdminSession): Promise<PasskeyRequestOptions> {
    return this.auth.stepUpOptions(session, new Date());
  }

  /** Verifies the passkey; sensitive actions are allowed for the next 10 minutes. */
  @Post("step-up/verify")
  @HttpCode(HttpStatus.OK)
  @RateLimited(sessionAccount)
  @ZodResponse({ status: 200, type: AdminStepUpResponseDto, description: "Confirmed." })
  @ApiProblems(400, 401)
  async stepUp(
    @CurrentAdminSession() session: AdminSession,
    @Body() body: PasskeyAssertionRequestDto,
    @Req() request: Request,
  ): Promise<AdminStepUpResponse> {
    const validUntil = await this.auth.stepUp(
      session,
      body.credential,
      requestContext(request),
      new Date(),
    );
    return { stepUpValidUntil: validUntil.toISOString() };
  }

  /** Ends this session. */
  @Post("sign-out")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: "Signed out." })
  @ApiProblems(401)
  async signOut(
    @CurrentAdminSession() session: AdminSession,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.signOut(session);
    clearSessionCookie(response);
  }

  /** Ends every session of the admin, this one included. */
  @Post("sign-out-everywhere")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: "Signed out on every device." })
  @ApiProblems(401)
  async signOutEverywhere(
    @CurrentAdminSession() session: AdminSession,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.signOutEverywhere(session, requestContext(request));
    clearSessionCookie(response);
  }

  /** The signed-in admin and the session. */
  @Get("me")
  @ZodResponse({ status: 200, type: AdminMeResponseDto, description: "The signed-in admin." })
  @ApiProblems(401)
  me(@CurrentAdminSession() session: AdminSession): Promise<AdminMeResponse> {
    return this.auth.me(session);
  }
}
