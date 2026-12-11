// OpenAPI description of problem-details error responses (ADR-0004, rule 3).
import { ProblemDetailsSchema } from "@knopagift/contracts";
import { STATUS_CODES } from "node:http";
import { applyDecorators } from "@nestjs/common";
import { ApiResponse } from "@nestjs/swagger";
import { createZodDto } from "nestjs-zod";

class ProblemDetailsDto extends createZodDto(ProblemDetailsSchema) {}

/** Documents the error statuses an endpoint can answer with, as `application/problem+json`. */
export function ApiProblems(...statuses: number[]): MethodDecorator & ClassDecorator {
  return applyDecorators(
    ...statuses.map((status) =>
      ApiResponse({
        status,
        description: `${STATUS_CODES[status] ?? "Error"} (problem details; see \`code\`)`,
        type: ProblemDetailsDto.Output,
      }),
    ),
  );
}
