import { Module, type DynamicModule, type Type } from "@nestjs/common";
import { LogStorefrontRevalidator, STOREFRONT_REVALIDATOR } from "./catalog/storefront-revalidator";
import { DatabaseModule, DEFAULT_POOL_SIZE } from "./db/database.module";
import type { JobHandler } from "./jobs/job-handler";
import { JobQueueModule } from "./jobs/job-queue.module";
import { JOB_HANDLERS, JOB_WORKER_OPTIONS, JobWorker } from "./jobs/job-worker";
import { MediaImageHandler } from "./media/media-image";
import { MediaPurgeHandler } from "./media/media-purge";
import { MediaVideoHandler } from "./media/media-video";
import { MediaStorageModule } from "./media-storage/media-storage.module";
import type { WorkerConfig } from "./worker.config";

/** Every job the worker runs. */
const HANDLERS: Type<JobHandler>[] = [MediaImageHandler, MediaVideoHandler, MediaPurgeHandler];

export interface WorkerModuleOptions {
  config: WorkerConfig;
  /** Tests run their own jobs. */
  handlers?: Type<JobHandler>[];
}

/** The worker process: the API's code base without HTTP. */
@Module({})
export class WorkerModule {
  static forRoot({ config, handlers = HANDLERS }: WorkerModuleOptions): DynamicModule {
    // Every running job may hold a connection; the queue needs a few of its own to record results.
    const poolSize = Math.max(DEFAULT_POOL_SIZE, handlers.length * config.jobs.concurrency + 5);
    return {
      module: WorkerModule,
      imports: [
        DatabaseModule.forRoot({ url: config.databaseUrl, poolSize }),
        MediaStorageModule.forRoot(config.mediaStorage),
        JobQueueModule,
      ],
      providers: [
        ...handlers,
        // Until E3 wires the storefront's endpoint, like in the API.
        { provide: STOREFRONT_REVALIDATOR, useClass: LogStorefrontRevalidator },
        {
          provide: JOB_HANDLERS,
          inject: handlers,
          useFactory: (...instances: JobHandler[]): JobHandler[] => instances,
        },
        { provide: JOB_WORKER_OPTIONS, useValue: config.jobs },
        JobWorker,
      ],
    };
  }
}
