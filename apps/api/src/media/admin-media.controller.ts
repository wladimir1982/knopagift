// /v1/admin/media and the gallery of a product (ADR-0011, #73). Changes that affect other items of
// the gallery answer with the whole gallery.
import {
  AdminMediaSchema,
  AdminProductMediaResponseSchema,
  CreateMediaUploadRequestSchema,
  CreateMediaUploadResponseSchema,
  CreateOriginalUploadRequestSchema,
  ReorderMediaRequestSchema,
  UpdateMediaRequestSchema,
  type AdminMedia,
  type AdminProductMediaResponse,
  type CreateMediaUploadResponse,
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
import { ApiTags } from "@nestjs/swagger";
import { ZodResponse, createZodDto } from "nestjs-zod";
import { ApiProblems } from "../http/problem-openapi";
import { MediaUploadsService } from "./media-uploads.service";
import { MediaService } from "./media.service";

class AdminMediaDto extends createZodDto(AdminMediaSchema) {}
class AdminProductMediaResponseDto extends createZodDto(AdminProductMediaResponseSchema) {}
class CreateMediaUploadRequestDto extends createZodDto(CreateMediaUploadRequestSchema) {}
class CreateMediaUploadResponseDto extends createZodDto(CreateMediaUploadResponseSchema) {}
class CreateOriginalUploadRequestDto extends createZodDto(CreateOriginalUploadRequestSchema) {}
class UpdateMediaRequestDto extends createZodDto(UpdateMediaRequestSchema) {}
class ReorderMediaRequestDto extends createZodDto(ReorderMediaRequestSchema) {}

@ApiTags("admin")
@ApiProblems(400, 401, 403, 404, 409, 422)
@Controller("admin/media")
export class AdminMediaController {
  constructor(
    private readonly uploads: MediaUploadsService,
    private readonly media: MediaService,
  ) {}

  /** Creates a pending item and a URL for each file, valid for 15 minutes. */
  @Post("uploads")
  @ZodResponse({ status: 201, type: CreateMediaUploadResponseDto, description: "Upload URLs." })
  createUpload(@Body() body: CreateMediaUploadRequestDto): Promise<CreateMediaUploadResponse> {
    return this.uploads.create(body);
  }

  /** Checks the uploaded files and queues their processing. Safe to repeat. */
  @Post(":id/finalize")
  @HttpCode(HttpStatus.OK)
  @ZodResponse({ status: 200, type: AdminMediaDto, description: "The media item." })
  finalize(@Param("id", ParseUUIDPipe) id: string): Promise<AdminMedia> {
    return this.uploads.finalize(id);
  }

  /** A URL for the unedited photo of an edited image. It is kept privately and never shown. */
  @Post(":id/original")
  @ZodResponse({ status: 201, type: CreateMediaUploadResponseDto, description: "The upload URL." })
  createOriginal(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: CreateOriginalUploadRequestDto,
  ): Promise<CreateMediaUploadResponse> {
    return this.uploads.createOriginal(id, body);
  }

  @Post(":id/original/finalize")
  @HttpCode(HttpStatus.OK)
  @ZodResponse({ status: 200, type: AdminMediaDto, description: "The media item." })
  finalizeOriginal(@Param("id", ParseUUIDPipe) id: string): Promise<AdminMedia> {
    return this.uploads.finalizeOriginal(id);
  }

  @Patch(":id")
  @ZodResponse({ status: 200, type: AdminMediaDto, description: "The media item." })
  update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: UpdateMediaRequestDto,
  ): Promise<AdminMedia> {
    return this.media.update(id, body);
  }

  @Post(":id/primary")
  @HttpCode(HttpStatus.OK)
  @ZodResponse({ status: 200, type: AdminProductMediaResponseDto, description: "The gallery." })
  setPrimary(@Param("id", ParseUUIDPipe) id: string): Promise<AdminProductMediaResponse> {
    return this.media.setPrimary(id);
  }

  /** Hides the item; it can be restored for 30 days. */
  @Delete(":id")
  @ZodResponse({ status: 200, type: AdminProductMediaResponseDto, description: "The gallery." })
  remove(@Param("id", ParseUUIDPipe) id: string): Promise<AdminProductMediaResponse> {
    return this.media.remove(id);
  }

  @Post(":id/restore")
  @HttpCode(HttpStatus.OK)
  @ZodResponse({ status: 200, type: AdminProductMediaResponseDto, description: "The gallery." })
  restore(@Param("id", ParseUUIDPipe) id: string): Promise<AdminProductMediaResponse> {
    return this.media.restore(id);
  }
}

@ApiTags("admin")
@ApiProblems(400, 401, 403, 404, 409)
@Controller("admin/products/:productId/media")
export class AdminProductMediaController {
  constructor(private readonly media: MediaService) {}

  @Get()
  @ZodResponse({ status: 200, type: AdminProductMediaResponseDto, description: "The gallery." })
  list(@Param("productId", ParseUUIDPipe) productId: string): Promise<AdminProductMediaResponse> {
    return this.media.list(productId);
  }

  @Put("order")
  @ZodResponse({ status: 200, type: AdminProductMediaResponseDto, description: "The gallery." })
  reorder(
    @Param("productId", ParseUUIDPipe) productId: string,
    @Body() body: ReorderMediaRequestDto,
  ): Promise<AdminProductMediaResponse> {
    return this.media.reorder(productId, body);
  }
}
