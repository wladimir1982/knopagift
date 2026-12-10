import { HealthResponseSchema, type HealthResponse } from "@knopagift/contracts";
import { Controller, Get } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { ZodResponse, createZodDto } from "nestjs-zod";

class HealthResponseDto extends createZodDto(HealthResponseSchema) {}

@ApiTags("public")
@Controller("public/health")
export class HealthController {
  @Get()
  @ZodResponse({ status: 200, type: HealthResponseDto, description: "The API is up." })
  check(): HealthResponse {
    return { status: "ok" };
  }
}
