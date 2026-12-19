// /v1/admin/products: products and their lifecycle. Variants: admin-product-variants.controller.ts.
import {
  AdminProductListQuerySchema,
  AdminProductListResponseSchema,
  CreateProductRequestSchema,
  ProductLifecycleRequestSchema,
  UpdateProductRequestSchema,
  type AdminProduct,
  type AdminProductListResponse,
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
  Query,
} from "@nestjs/common";
import { ApiNoContentResponse, ApiTags } from "@nestjs/swagger";
import { ZodResponse, createZodDto } from "nestjs-zod";
import { CurrentAdminSession, type AdminSession } from "../admin-auth/admin-session";
import { ApiProblems } from "../http/problem-openapi";
import { AdminProductDto } from "./admin-product.dto";
import { ProductsService } from "./products.service";

class AdminProductListQueryDto extends createZodDto(AdminProductListQuerySchema) {}
class AdminProductListDto extends createZodDto(AdminProductListResponseSchema) {}
class CreateProductRequestDto extends createZodDto(CreateProductRequestSchema) {}
class UpdateProductRequestDto extends createZodDto(UpdateProductRequestSchema) {}
class ProductLifecycleRequestDto extends createZodDto(ProductLifecycleRequestSchema) {}

@ApiTags("admin")
@ApiProblems(401, 403)
@Controller("admin/products")
export class AdminProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  @ZodResponse({ status: 200, type: AdminProductListDto, description: "One page of products." })
  @ApiProblems(400)
  list(@Query() query: AdminProductListQueryDto): Promise<AdminProductListResponse> {
    return this.products.list(query);
  }

  @Get(":id")
  @ZodResponse({ status: 200, type: AdminProductDto, description: "The product." })
  @ApiProblems(400, 404)
  get(@Param("id", ParseUUIDPipe) id: string): Promise<AdminProduct> {
    return this.products.get(id);
  }

  @Post()
  @ZodResponse({ status: 201, type: AdminProductDto, description: "The new draft." })
  @ApiProblems(400, 409, 422)
  create(@Body() body: CreateProductRequestDto): Promise<AdminProduct> {
    return this.products.create(body);
  }

  @Patch(":id")
  @ZodResponse({ status: 200, type: AdminProductDto, description: "The changed product." })
  @ApiProblems(400, 404, 409, 422)
  update(
    @CurrentAdminSession() session: AdminSession,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: UpdateProductRequestDto,
  ): Promise<AdminProduct> {
    return this.products.update(session, id, body);
  }

  /** Puts a draft or hidden product on the storefront; 422 lists what is missing. */
  @Post(":id/publish")
  @HttpCode(HttpStatus.OK)
  @ZodResponse({ status: 200, type: AdminProductDto, description: "The product." })
  @ApiProblems(400, 404, 409, 422)
  publish(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: ProductLifecycleRequestDto,
  ): Promise<AdminProduct> {
    return this.products.changeStatus(id, "publish", body.version);
  }

  /** Takes a published product off the storefront. */
  @Post(":id/hide")
  @HttpCode(HttpStatus.OK)
  @ZodResponse({ status: 200, type: AdminProductDto, description: "The product." })
  @ApiProblems(400, 404, 409)
  hide(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: ProductLifecycleRequestDto,
  ): Promise<AdminProduct> {
    return this.products.changeStatus(id, "hide", body.version);
  }

  /** Archives a product; it is read-only until it is restored. */
  @Post(":id/archive")
  @HttpCode(HttpStatus.OK)
  @ZodResponse({ status: 200, type: AdminProductDto, description: "The product." })
  @ApiProblems(400, 404, 409)
  archive(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: ProductLifecycleRequestDto,
  ): Promise<AdminProduct> {
    return this.products.changeStatus(id, "archive", body.version);
  }

  /** Brings an archived product back: hidden when it is complete, otherwise a draft. */
  @Post(":id/restore")
  @HttpCode(HttpStatus.OK)
  @ZodResponse({ status: 200, type: AdminProductDto, description: "The product." })
  @ApiProblems(400, 404, 409)
  restore(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: ProductLifecycleRequestDto,
  ): Promise<AdminProduct> {
    return this.products.changeStatus(id, "restore", body.version);
  }

  /** Only a draft without stock movements. Needs a recent step-up. */
  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: "Deleted." })
  @ApiProblems(400, 404, 409)
  async remove(
    @CurrentAdminSession() session: AdminSession,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.products.remove(session, id);
  }
}
