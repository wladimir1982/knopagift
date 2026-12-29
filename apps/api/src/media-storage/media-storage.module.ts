import { Global, Module, type DynamicModule } from "@nestjs/common";
import { LocalMediaController } from "./local-media.controller";
import { LocalMediaStorage } from "./local-media-storage";
import { MEDIA_STORAGE } from "./media-storage";
import type { MediaStorageConfig } from "./media-storage.config";
import { S3MediaStorage } from "./s3-media-storage";

/** The media storage port (ADR-0011). Global: any module can inject MEDIA_STORAGE. */
@Global()
@Module({})
export class MediaStorageModule {
  static forRoot(config: MediaStorageConfig): DynamicModule {
    if (config.driver === "s3") {
      return {
        module: MediaStorageModule,
        providers: [{ provide: MEDIA_STORAGE, useValue: new S3MediaStorage(config) }],
        exports: [MEDIA_STORAGE],
      };
    }
    return {
      module: MediaStorageModule,
      // Only here: with S3 the /v1/dev/media routes do not exist.
      controllers: [LocalMediaController],
      providers: [
        { provide: LocalMediaStorage, useValue: new LocalMediaStorage(config) },
        { provide: MEDIA_STORAGE, useExisting: LocalMediaStorage },
      ],
      exports: [MEDIA_STORAGE],
    };
  }
}
