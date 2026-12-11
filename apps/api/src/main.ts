import { existsSync } from "node:fs";
import { join } from "node:path";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module";
import { loadConfig } from "./config";
import { APP_OPTIONS, configureApp } from "./configure-app";

// apps/api/.env, resolved from dist/ so it does not depend on the working directory.
const ENV_FILE = join(__dirname, "..", ".env");

async function bootstrap(): Promise<void> {
  // Local development reads apps/api/.env; in production variables come from the environment.
  if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

  const config = loadConfig();
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.forRoot({ config }),
    APP_OPTIONS,
  );
  configureApp(app, config);
  await app.listen(config.port);
}

bootstrap().catch((error: unknown) => {
  console.error("API failed to start:", error);
  process.exit(1);
});
