import {
  HealthResponseSchema,
  ReadinessResponseSchema,
  type HealthResponse,
  type ReadinessResponse,
} from "@knopagift/contracts";
import { Controller, Get, Header, HttpStatus, Res } from "@nestjs/common";
import { ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { ZodResponse, createZodDto } from "nestjs-zod";
import { DatabaseReadiness } from "../db/database-readiness";

class HealthResponseDto extends createZodDto(HealthResponseSchema) {}
class ReadinessResponseDto extends createZodDto(ReadinessResponseSchema) {}

@ApiTags("public")
@Controller("public/health")
export class HealthController {
  constructor(private readonly database: DatabaseReadiness) {}

  /** Liveness: the process answers. Independent of the database, so a database outage never
   * makes an orchestrator restart a healthy API. */
  @Get()
  @ZodResponse({ status: 200, type: HealthResponseDto, description: "The API is up." })
  check(): HealthResponse {
    return { status: "ok" };
  }

  /**
   * Readiness: the API can serve requests (the database answers `select 1`). Public, like every
   * /v1/public route (ADR-0004), but never cached: a CDN must not keep an old answer. The 503 body
   * is only the status; the reason is logged.
   */
  @Get("ready")
  @Header("Cache-Control", "no-store")
  @ZodResponse({ status: 200, type: ReadinessResponseDto, description: "The API is ready." })
  @ApiResponse({
    status: 503,
    // The output schema, as @ZodResponse uses: the input one would add a duplicate to the contract.
    type: ReadinessResponseDto.Output,
    description: "The database does not answer; the body is { status: 'unavailable' }.",
  })
  async ready(@Res({ passthrough: true }) response: Response): Promise<ReadinessResponse> {
    if (await this.database.isReady()) return { status: "ok" };
    response.status(HttpStatus.SERVICE_UNAVAILABLE);
    return { status: "unavailable" };
  }
}
