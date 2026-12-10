import type { INestApplication } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from "@nestjs/swagger";
import { cleanupOpenApiDoc } from "nestjs-zod";
import type { ApiConfig } from "./config";

export const API_VERSION_PREFIX = "v1";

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
export function configureApp(app: INestApplication, config: ApiConfig): void {
  configureRouting(app);
  app.enableCors({ origin: config.adminOrigins, credentials: true });
  app.enableShutdownHooks();

  if (!config.isProduction) {
    SwaggerModule.setup("docs", app, () => createOpenApiDocument(app));
  }
}
