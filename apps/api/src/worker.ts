// The background worker (ADR-0011): `node dist/worker.js`, next to the API (dist/main.js).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { NestFactory } from "@nestjs/core";
import { JobWorker } from "./jobs/job-worker";
import { configureImageProcessing } from "./media/image-pipeline";
import { loadWorkerConfig } from "./worker.config";
import { WorkerModule } from "./worker.module";

// apps/api/.env, resolved from dist/ so it does not depend on the working directory.
const ENV_FILE = join(__dirname, "..", ".env");

async function bootstrap(): Promise<void> {
  // Local development reads apps/api/.env; in production variables come from the environment.
  if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

  const config = loadWorkerConfig();
  configureImageProcessing(config.images);
  const app = await NestFactory.createApplicationContext(WorkerModule.forRoot({ config }));
  // SIGTERM and SIGINT stop the worker gracefully (JobWorker.beforeApplicationShutdown).
  app.enableShutdownHooks();
  await app.get(JobWorker).start();
}

bootstrap().catch((error: unknown) => {
  console.error("Worker failed to start:", error);
  process.exit(1);
});
