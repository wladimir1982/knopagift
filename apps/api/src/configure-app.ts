import type { INestApplication } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { cleanupOpenApiDoc } from "nestjs-zod";
import type { ApiConfig } from "./config";

export const API_VERSION_PREFIX = "v1";

/** Applies settings shared by the running server and the tests. */
export function configureApp(app: INestApplication, config: ApiConfig): void {
  app.setGlobalPrefix(API_VERSION_PREFIX);
  app.enableCors({ origin: config.adminOrigins, credentials: true });
  app.enableShutdownHooks();

  if (!config.isProduction) {
    const document = new DocumentBuilder()
      .setTitle("KnopaGift API")
      .setVersion(API_VERSION_PREFIX)
      .build();
    SwaggerModule.setup("docs", app, () =>
      cleanupOpenApiDoc(SwaggerModule.createDocument(app, document)),
    );
  }
}
