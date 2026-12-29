// /v1/admin/products/:productId/addon-groups (ADR-0017). Like the variants, changes answer with the
// whole product: its version covers its groups, and the next change needs the new one.
import {
  CreateAddonGroupRequestSchema,
  RemoveAddonGroupQuerySchema,
  ReorderAddonGroupsRequestSchema,
  UpdateAddonGroupRequestSchema,
  type AdminProduct,
} from "@knopagift/contracts";
import {
  Body,
  Controller,
  Delete,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { ZodResponse, createZodDto } from "nestjs-zod";
import { ApiProblems } from "../http/problem-openapi";
import { AddonGroupsService } from "./addon-groups.service";
import { AdminProductDto } from "./admin-product.dto";

class CreateAddonGroupRequestDto extends createZodDto(CreateAddonGroupRequestSchema) {}
class UpdateAddonGroupRequestDto extends createZodDto(UpdateAddonGroupRequestSchema) {}
class ReorderAddonGroupsRequestDto extends createZodDto(ReorderAddonGroupsRequestSchema) {}
class RemoveAddonGroupQueryDto extends createZodDto(RemoveAddonGroupQuerySchema) {}

@ApiTags("admin")
@ApiProblems(400, 401, 403, 404, 409, 422)
@Controller("admin/products/:productId/addon-groups")
export class AdminAddonGroupsController {
  constructor(private readonly groups: AddonGroupsService) {}

  @Post()
  @ZodResponse({ status: 201, type: AdminProductDto, description: "The product." })
  add(
    @Param("productId", ParseUUIDPipe) productId: string,
    @Body() body: CreateAddonGroupRequestDto,
  ): Promise<AdminProduct> {
    return this.groups.add(productId, body);
  }

  @Put("order")
  @ZodResponse({ status: 200, type: AdminProductDto, description: "The product." })
  reorder(
    @Param("productId", ParseUUIDPipe) productId: string,
    @Body() body: ReorderAddonGroupsRequestDto,
  ): Promise<AdminProduct> {
    return this.groups.reorder(productId, body);
  }

  @Patch(":groupId")
  @ZodResponse({ status: 200, type: AdminProductDto, description: "The product." })
  update(
    @Param("productId", ParseUUIDPipe) productId: string,
    @Param("groupId", ParseUUIDPipe) groupId: string,
    @Body() body: UpdateAddonGroupRequestDto,
  ): Promise<AdminProduct> {
    return this.groups.update(productId, groupId, body);
  }

  /** Removes the group and its choices; the accessories stay. */
  @Delete(":groupId")
  @ZodResponse({ status: 200, type: AdminProductDto, description: "The product." })
  remove(
    @Param("productId", ParseUUIDPipe) productId: string,
    @Param("groupId", ParseUUIDPipe) groupId: string,
    @Query() query: RemoveAddonGroupQueryDto,
  ): Promise<AdminProduct> {
    return this.groups.remove(productId, groupId, query.version);
  }
}
