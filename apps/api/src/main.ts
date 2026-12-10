import { existsSync } from "node:fs";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { loadConfig } from "./config";
import { configureApp } from "./configure-app";

async function bootstrap(): Promise<void> {
  // Local development reads apps/api/.env; in production variables come from the environment.
  if (existsSync(".env")) process.loadEnvFile(".env");

  const config = loadConfig();
  const app = await NestFactory.create(AppModule);
  configureApp(app, config);
  await app.listen(config.port);
}

void bootstrap();
