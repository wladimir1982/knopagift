// The background worker (ADR-0011): `node dist/worker.js`, next to the API (dist/main.js).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { JobWorker } from "./jobs/job-worker";
import { configureImageProcessing } from "./media/image-pipeline";
import { configureVideoProcessing, missingVideoTools } from "./media/video-pipeline";
import { loadWorkerConfig } from "./worker.config";
import { WorkerModule } from "./worker.module";

// apps/api/.env, resolved from dist/ so it does not depend on the working directory.
const ENV_FILE = join(__dirname, "..", ".env");

async function bootstrap(): Promise<void> {
  // Local development reads apps/api/.env; in production variables come from the environment.
  if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

  const config = loadWorkerConfig();
  configureImageProcessing(config.images);
  configureVideoProcessing(config.videos);
  const app = await NestFactory.createApplicationContext(WorkerModule.forRoot({ config }));
  // SIGTERM and SIGINT stop the worker gracefully (JobWorker.beforeApplicationShutdown).
  app.enableShutdownHooks();
  // Photos do not need them, so the worker starts all the same.
  const missing = await missingVideoTools();
  if (missing.length > 0) {
    new Logger("Worker").error(
      `Videos cannot be processed, missing: ${missing.join("; ")}. See docs/media.md`,
    );
  }
  await app.get(JobWorker).start();
}

bootstrap().catch((error: unknown) => {
  console.error("Worker failed to start:", error);
  process.exit(1);
});
