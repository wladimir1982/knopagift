import { AdminProductSchema } from "@knopagift/contracts";
import { createZodDto } from "nestjs-zod";

/** One class for both product controllers: OpenAPI schemas are named after their class. */
export class AdminProductDto extends createZodDto(AdminProductSchema) {}
