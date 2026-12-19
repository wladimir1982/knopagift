ALTER TABLE "product_variants" DROP CONSTRAINT "product_variants_sku_key";--> statement-breakpoint
ALTER TABLE "category_translations" DROP CONSTRAINT "category_translations_slug_not_empty";--> statement-breakpoint
ALTER TABLE "collection_translations" DROP CONSTRAINT "collection_translations_slug_not_empty";--> statement-breakpoint
ALTER TABLE "product_translations" DROP CONSTRAINT "product_translations_slug_not_empty";--> statement-breakpoint
ALTER TABLE "product_variants" DROP CONSTRAINT "product_variants_price_not_negative";--> statement-breakpoint
ALTER TABLE "categories" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "collections" ADD COLUMN "position" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "collections" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "product_variants" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "product_variants" ALTER COLUMN "price_amount" DROP NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "product_variants_live_sku_unique" ON "product_variants" ("sku") WHERE "archived_at" IS NULL;--> statement-breakpoint
ALTER TABLE "category_translations" ADD CONSTRAINT "category_translations_slug_format" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$');--> statement-breakpoint
ALTER TABLE "collection_translations" ADD CONSTRAINT "collection_translations_slug_format" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$');--> statement-breakpoint
ALTER TABLE "collections" ADD CONSTRAINT "collections_position_not_negative" CHECK ("position" >= 0);--> statement-breakpoint
ALTER TABLE "product_translations" ADD CONSTRAINT "product_translations_slug_format" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$');--> statement-breakpoint
-- Hand-written (#54): zero is no longer a price; NULL means "not set yet".
UPDATE "product_variants" SET "price_amount" = NULL WHERE "price_amount" = 0;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_price_positive" CHECK ("price_amount" > 0);