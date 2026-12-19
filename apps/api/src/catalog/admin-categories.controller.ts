// /v1/admin/categories
import {
  AdminCategoryListResponseSchema,
  AdminCategorySchema,
  CreateCategoryRequestSchema,
  ReorderCategoriesRequestSchema,
  UpdateCategoryRequestSchema,
  type AdminCategory,
  type AdminCategoryListResponse,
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
import { CategoriesService } from "./categories.service";

class AdminCategoryListDto extends createZodDto(AdminCategoryListResponseSchema) {}
class AdminCategoryDto extends createZodDto(AdminCategorySchema) {}
class CreateCategoryRequestDto extends createZodDto(CreateCategoryRequestSchema) {}
class UpdateCategoryRequestDto extends createZodDto(UpdateCategoryRequestSchema) {}
class ReorderCategoriesRequestDto extends createZodDto(ReorderCategoriesRequestSchema) {}

@ApiTags("admin")
@ApiProblems(401, 403)
@Controller("admin/categories")
export class AdminCategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  @ZodResponse({
    status: 200,
    type: AdminCategoryListDto,
    description: "Every category, siblings in display order.",
  })
  async list(): Promise<AdminCategoryListResponse> {
    return { items: await this.categories.list() };
  }

  @Get(":id")
  @ZodResponse({ status: 200, type: AdminCategoryDto, description: "The category." })
  @ApiProblems(400, 404)
  get(@Param("id", ParseUUIDPipe) id: string): Promise<AdminCategory> {
    return this.categories.get(id);
  }

  @Post()
  @ZodResponse({ status: 201, type: AdminCategoryDto, description: "The new category." })
  @ApiProblems(400, 409, 422)
  create(@Body() body: CreateCategoryRequestDto): Promise<AdminCategory> {
    return this.categories.create(body);
  }

  @Put("order")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: "Reordered." })
  @ApiProblems(400, 409)
  async reorder(@Body() body: ReorderCategoriesRequestDto): Promise<void> {
    await this.categories.reorder(body);
  }

  @Patch(":id")
  @ZodResponse({ status: 200, type: AdminCategoryDto, description: "The changed category." })
  @ApiProblems(400, 404, 409, 422)
  update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: UpdateCategoryRequestDto,
  ): Promise<AdminCategory> {
    return this.categories.update(id, body);
  }

  /** Only a category without products and subcategories. Needs a recent step-up. */
  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: "Deleted." })
  @ApiProblems(400, 404, 409)
  async remove(
    @CurrentAdminSession() session: AdminSession,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.categories.remove(session, id);
  }
}
