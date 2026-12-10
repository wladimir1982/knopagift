// Writes the OpenAPI document to apps/api/openapi.json without starting the HTTP server.
// Run through `pnpm generate`; packages/api-client is generated from the written file (ADR-0004).
//
// Generation must never need a database, secrets or any other environment: CI runs it to detect
// contract drift (#18) without them. When the database module lands, keep it out of this path
// (no eager connection at module init) or provide a stub here.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { configureRouting, createOpenApiDocument } from "./configure-app";

const OPENAPI_FILE = join(__dirname, "..", "openapi.json");

async function main(): Promise<void> {
  const app = await NestFactory.create(AppModule, { logger: ["error", "warn"] });
  configureRouting(app);
  const document = createOpenApiDocument(app);
  writeFileSync(OPENAPI_FILE, `${JSON.stringify(document, null, 2)}\n`);
  await app.close();
}

main().catch((error: unknown) => {
  console.error("OpenAPI generation failed:", error);
  process.exit(1);
});
