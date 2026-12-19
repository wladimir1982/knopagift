// /v1/admin/collections
import {
  AdminCollectionListResponseSchema,
  AdminCollectionSchema,
  CreateCollectionRequestSchema,
  ReorderCollectionsRequestSchema,
  UpdateCollectionRequestSchema,
  type AdminCollection,
  type AdminCollectionListResponse,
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
  Put,
} from "@nestjs/common";
import { ApiNoContentResponse, ApiTags } from "@nestjs/swagger";
import { ZodResponse, createZodDto } from "nestjs-zod";
import { CurrentAdminSession, type AdminSession } from "../admin-auth/admin-session";
import { ApiProblems } from "../http/problem-openapi";
import { CollectionsService } from "./collections.service";

class AdminCollectionListDto extends createZodDto(AdminCollectionListResponseSchema) {}
class AdminCollectionDto extends createZodDto(AdminCollectionSchema) {}
class CreateCollectionRequestDto extends createZodDto(CreateCollectionRequestSchema) {}
class UpdateCollectionRequestDto extends createZodDto(UpdateCollectionRequestSchema) {}
class ReorderCollectionsRequestDto extends createZodDto(ReorderCollectionsRequestSchema) {}

@ApiTags("admin")
@ApiProblems(401, 403)
@Controller("admin/collections")
export class AdminCollectionsController {
  constructor(private readonly collections: CollectionsService) {}

  @Get()
  @ZodResponse({
    status: 200,
    type: AdminCollectionListDto,
    description: "Every collection in display order.",
  })
  async list(): Promise<AdminCollectionListResponse> {
    return { items: await this.collections.list() };
  }

  @Get(":id")
  @ZodResponse({ status: 200, type: AdminCollectionDto, description: "The collection." })
  @ApiProblems(400, 404)
  get(@Param("id", ParseUUIDPipe) id: string): Promise<AdminCollection> {
    return this.collections.get(id);
  }

  @Post()
  @ZodResponse({ status: 201, type: AdminCollectionDto, description: "The new collection." })
  @ApiProblems(400, 409)
  create(@Body() body: CreateCollectionRequestDto): Promise<AdminCollection> {
    return this.collections.create(body);
  }

  @Put("order")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: "Reordered." })
  @ApiProblems(400, 409)
  async reorder(@Body() body: ReorderCollectionsRequestDto): Promise<void> {
    await this.collections.reorder(body);
  }

  @Patch(":id")
  @ZodResponse({ status: 200, type: AdminCollectionDto, description: "The changed collection." })
  @ApiProblems(400, 404, 409)
  update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: UpdateCollectionRequestDto,
  ): Promise<AdminCollection> {
    return this.collections.update(id, body);
  }

  /** Only a collection without products. Needs a recent step-up. */
  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: "Deleted." })
  @ApiProblems(400, 404, 409)
  async remove(
    @CurrentAdminSession() session: AdminSession,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.collections.remove(session, id);
  }
}
