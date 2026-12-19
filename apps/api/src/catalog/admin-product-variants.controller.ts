// /v1/admin/products/:productId/variants. Changes answer with the whole product: its version covers
// its variants, and the next change needs the new one.
import {
  CreateProductVariantRequestSchema,
  RemoveProductVariantQuerySchema,
  ReorderProductVariantsRequestSchema,
  StockAdjustmentRequestSchema,
  StockAdjustmentResponseSchema,
  UpdateProductVariantRequestSchema,
  type AdminProduct,
  type StockAdjustmentResponse,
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
import { CurrentAdminSession, type AdminSession } from "../admin-auth/admin-session";
import { ApiProblems } from "../http/problem-openapi";
import { AdminProductDto } from "./admin-product.dto";
import { ProductVariantsService } from "./product-variants.service";

class CreateProductVariantRequestDto extends createZodDto(CreateProductVariantRequestSchema) {}
class UpdateProductVariantRequestDto extends createZodDto(UpdateProductVariantRequestSchema) {}
class ReorderProductVariantsRequestDto extends createZodDto(ReorderProductVariantsRequestSchema) {}
class RemoveProductVariantQueryDto extends createZodDto(RemoveProductVariantQuerySchema) {}
class StockAdjustmentRequestDto extends createZodDto(StockAdjustmentRequestSchema) {}
class StockAdjustmentResponseDto extends createZodDto(StockAdjustmentResponseSchema) {}

@ApiTags("admin")
@ApiProblems(400, 401, 403, 404, 409)
@Controller("admin/products/:productId/variants")
export class AdminProductVariantsController {
  constructor(private readonly variants: ProductVariantsService) {}

  @Post()
  @ZodResponse({ status: 201, type: AdminProductDto, description: "The product." })
  @ApiProblems(422)
  add(
    @Param("productId", ParseUUIDPipe) productId: string,
    @Body() body: CreateProductVariantRequestDto,
  ): Promise<AdminProduct> {
    return this.variants.add(productId, body);
  }

  @Put("order")
  @ZodResponse({ status: 200, type: AdminProductDto, description: "The product." })
  reorder(
    @Param("productId", ParseUUIDPipe) productId: string,
    @Body() body: ReorderProductVariantsRequestDto,
  ): Promise<AdminProduct> {
    return this.variants.reorder(productId, body);
  }

  @Patch(":variantId")
  @ZodResponse({ status: 200, type: AdminProductDto, description: "The product." })
  @ApiProblems(422)
  update(
    @Param("productId", ParseUUIDPipe) productId: string,
    @Param("variantId", ParseUUIDPipe) variantId: string,
    @Body() body: UpdateProductVariantRequestDto,
  ): Promise<AdminProduct> {
    return this.variants.update(productId, variantId, body);
  }

  /** Archives a variant with stock movements instead. Never the last one. Needs a recent step-up. */
  @Delete(":variantId")
  @ZodResponse({ status: 200, type: AdminProductDto, description: "The product." })
  remove(
    @CurrentAdminSession() session: AdminSession,
    @Param("productId", ParseUUIDPipe) productId: string,
    @Param("variantId", ParseUUIDPipe) variantId: string,
    @Query() query: RemoveProductVariantQueryDto,
  ): Promise<AdminProduct> {
    return this.variants.remove(session, productId, variantId, query.version);
  }

  /** The only way to change stock by hand; every adjustment is logged. */
  @Post(":variantId/stock-adjustments")
  @ZodResponse({ status: 201, type: StockAdjustmentResponseDto, description: "The new stock." })
  @ApiProblems(422)
  adjustStock(
    @CurrentAdminSession() session: AdminSession,
    @Param("productId", ParseUUIDPipe) productId: string,
    @Param("variantId", ParseUUIDPipe) variantId: string,
    @Body() body: StockAdjustmentRequestDto,
  ): Promise<StockAdjustmentResponse> {
    return this.variants.adjustStock(session, productId, variantId, body);
  }
}
