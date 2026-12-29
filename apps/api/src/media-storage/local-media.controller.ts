// What R2 does in production, for the local adapter: accepts uploads to presigned URLs and serves
// the public files. Registered only when MEDIA_STORAGE=local, which production refuses, and left
// out of the OpenAPI document: clients use the URLs they are given (docs/media-storage.md).
import { Controller, Get, HttpCode, HttpStatus, Param, Put, Query, Req, Res } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { ProblemException } from "../http/problem";
import { LOCAL_MEDIA_ROUTE, LocalMediaStorage } from "./local-media-storage";
import { MEDIA_BUCKETS, type MediaObjectRef } from "./media-storage";
import type { SignedUpload } from "./upload-signature";
import { InvalidMediaKeyError } from "./validation";

@ApiExcludeController()
@Controller(LOCAL_MEDIA_ROUTE)
export class LocalMediaController {
  constructor(private readonly storage: LocalMediaStorage) {}

  /** The signature in the URL is the authorisation, as on R2: no session or cookie. */
  @Put("uploads/:bucket/*key")
  @HttpCode(HttpStatus.OK)
  async upload(
    @Param("bucket") bucketName: string,
    @Param("key") keySegments: string[],
    @Query() query: Record<string, unknown>,
    @Req() request: Request,
  ): Promise<void> {
    const bucket = MEDIA_BUCKETS.find((name) => name === bucketName);
    if (!bucket) throw new ProblemException(HttpStatus.NOT_FOUND, "not_found");
    const upload: SignedUpload = {
      bucket,
      key: keySegments.join("/"),
      contentType: String(query.contentType),
      size: Number(query.size),
      expires: Number(query.expires),
    };
    if (!this.storage.isUploadAllowed(upload, String(query.signature))) {
      throw new ProblemException(
        HttpStatus.FORBIDDEN,
        "forbidden",
        "The upload URL is invalid or has expired",
      );
    }
    if (request.headers["content-type"] !== upload.contentType) {
      throw new ProblemException(
        HttpStatus.FORBIDDEN,
        "forbidden",
        "Content-Type is not the declared one",
      );
    }
    // Node ends the body at Content-Length, so checking the header is enough to check the size.
    if (request.headers["content-length"] !== String(upload.size)) {
      throw new ProblemException(
        HttpStatus.FORBIDDEN,
        "forbidden",
        "Content-Length is not the declared size",
      );
    }
    try {
      await this.storage.put(
        upload,
        { stream: request, size: upload.size },
        { contentType: upload.contentType },
      );
    } catch (error) {
      // The browser cancelled or lost the connection: nothing is stored and nobody is waiting.
      if (!isDisconnect(error)) throw error;
    }
  }

  /** Answers range requests too, which browsers need to play and seek video. */
  @Get("public/*key")
  async serve(@Param("key") keySegments: string[], @Res() response: Response): Promise<void> {
    const ref: MediaObjectRef = { bucket: "media", key: keySegments.join("/") };
    const info = await this.storage.find(ref).catch((error: unknown) => {
      if (error instanceof InvalidMediaKeyError) return undefined;
      throw error;
    });
    if (!info) throw new ProblemException(HttpStatus.NOT_FOUND, "not_found");
    response.setHeader("Content-Type", info.contentType);
    response.setHeader("X-Content-Type-Options", "nosniff");
    if (info.cacheControl) response.setHeader("Cache-Control", info.cacheControl);
    await new Promise<void>((resolve, reject) => {
      response.sendFile(
        info.file,
        // `root`, because sendFile refuses absolute paths through a dot folder such as .media.
        { root: info.directory, cacheControl: false },
        (error?: Error) => {
          // After the headers there is nothing left to answer: the browser closed the connection,
          // as video players do.
          if (error && !response.headersSent) reject(error);
          else resolve();
        },
      );
    });
  }
}

function isDisconnect(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ECONNRESET" || code === "ERR_STREAM_PREMATURE_CLOSE";
}
