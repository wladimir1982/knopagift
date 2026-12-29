import type { INestApplication, NestApplicationOptions } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from "@nestjs/swagger";
import { cleanupOpenApiDoc } from "nestjs-zod";
import type { ApiConfig } from "./config";

export const API_VERSION_PREFIX = "v1";

/**
 * Options for creating the application: Nest's default body parsers are off, because they also
 * parse URL-encoded forms; configureApp() adds a JSON parser only (ADR-0006, CSRF: request bodies
 * are JSON only).
 */
export const APP_OPTIONS = { bodyParser: false } as const satisfies NestApplicationOptions;

/**
 * Large enough for a product with full descriptions and stories in every locale (Cyrillic takes two
 * bytes a letter), and for a WebAuthn attestation with a certificate chain.
 */
const JSON_BODY_LIMIT = "256kb";

/** Routing shared by the server, the tests and OpenAPI generation. */
export function configureRouting(app: INestApplication): void {
  app.setGlobalPrefix(API_VERSION_PREFIX);
}

/**
 * Builds the OpenAPI document: served at /docs and written to openapi.json by `pnpm generate`.
 * Operation ids are `<controller><Method>` (e.g. `healthCheck`); the generated client names its
 * functions after them, so renaming a controller method renames the client function.
 */
export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle("KnopaGift API")
    .setVersion(API_VERSION_PREFIX)
    .build();
  const document = SwaggerModule.createDocument(app, config, {
    operationIdFactory: (controllerKey, methodKey) => {
      const resource = controllerKey.replace(/Controller$/, "");
      return `${resource.charAt(0).toLowerCase()}${resource.slice(1)}${methodKey.charAt(0).toUpperCase()}${methodKey.slice(1)}`;
    },
  });
  return cleanupOpenApiDoc(document);
}

/** Applies settings shared by the running server and the tests. */
export function configureApp(app: NestExpressApplication, config: ApiConfig): void {
  // Where req.ip comes from; never `true` (src/config.ts).
  app.set("trust proxy", config.trustProxy);
  app.disable("x-powered-by");
  app.useBodyParser("json", { limit: JSON_BODY_LIMIT });
  configureRouting(app);
  app.enableCors({ origin: config.adminOrigins, credentials: true });
  app.enableShutdownHooks();

  if (!config.isProduction) {
    SwaggerModule.setup("docs", app, () => createOpenApiDocument(app));
  }
}
