// Writes the OpenAPI document to apps/api/openapi.json without starting the HTTP server.
// Run through `pnpm generate`; packages/api-client is generated from the written file (ADR-0004).
//
// Generation must never need a database, secrets or any other environment: CI runs it to detect
// contract drift (#18) without them. The database pool connects on its first query, which never
// happens here, so a placeholder URL is enough (ADR-0005, rule 8).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { loadConfig } from "./config";
import { configureRouting, createOpenApiDocument } from "./configure-app";

const OPENAPI_FILE = join(__dirname, "..", "openapi.json");
// `.invalid` is a reserved TLD: if anything ever did connect, it would fail instead of reaching a host.
const PLACEHOLDER_DATABASE_URL = "postgres://openapi-generation.invalid/none";

async function main(): Promise<void> {
  const app = await NestFactory.create(
    // Development defaults: generation reads no environment.
    AppModule.forRoot({
      config: loadConfig({ NODE_ENV: "development", DATABASE_URL: PLACEHOLDER_DATABASE_URL }),
    }),
    { logger: ["error", "warn"] },
  );
  configureRouting(app);
  const document = createOpenApiDocument(app);
  writeFileSync(OPENAPI_FILE, `${JSON.stringify(document, null, 2)}\n`);
  await app.close();
}

main().catch((error: unknown) => {
  console.error("OpenAPI generation failed:", error);
  process.exit(1);
});
