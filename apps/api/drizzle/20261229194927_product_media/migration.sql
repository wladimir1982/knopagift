CREATE TYPE "media_file_format" AS ENUM('avif', 'webp', 'jpeg', 'mp4');--> statement-breakpoint
CREATE TYPE "media_file_kind" AS ENUM('image', 'og', 'video', 'poster');--> statement-breakpoint
CREATE TYPE "media_provenance" AS ENUM('photo', 'edited', 'ai_generated');--> statement-breakpoint
CREATE TYPE "media_source_role" AS ENUM('master', 'frame', 'original');--> statement-breakpoint
CREATE TYPE "media_status" AS ENUM('pending', 'processing', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "media_type" AS ENUM('image', 'video', 'spin');--> statement-breakpoint
CREATE TABLE "product_media" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"product_id" uuid,
	"type" "media_type" NOT NULL,
	"status" "media_status" DEFAULT 'pending'::"media_status" NOT NULL,
	"failure_reason" text,
	"provenance" "media_provenance" NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"variant_id" uuid,
	"content_hash" text,
	"width" integer,
	"height" integer,
	"dominant_color" text,
	"thumb_hash" text,
	"duration_ms" integer,
	"deleted_at" timestamp with time zone,
	"purged_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_media_primary_real_image" CHECK (NOT "is_primary" OR ("type" = 'image' AND "provenance" <> 'ai_generated' AND "deleted_at" IS NULL)),
	CONSTRAINT "product_media_product_unless_deleted" CHECK ("product_id" IS NOT NULL OR "deleted_at" IS NOT NULL),
	CONSTRAINT "product_media_purged_after_deleted" CHECK ("purged_at" IS NULL OR "deleted_at" IS NOT NULL),
	CONSTRAINT "product_media_failure_reason" CHECK (("status" = 'failed') = ("failure_reason" IS NOT NULL)),
	CONSTRAINT "product_media_ready_has_dimensions" CHECK ("status" <> 'ready' OR ("width" IS NOT NULL AND "height" IS NOT NULL)),
	CONSTRAINT "product_media_position_not_negative" CHECK ("position" >= 0),
	CONSTRAINT "product_media_width_positive" CHECK ("width" > 0),
	CONSTRAINT "product_media_height_positive" CHECK ("height" > 0),
	CONSTRAINT "product_media_duration_of_video" CHECK ("duration_ms" IS NULL OR ("type" = 'video' AND "duration_ms" > 0))
);
--> statement-breakpoint
CREATE TABLE "product_media_addon_choices" (
	"media_id" uuid,
	"choice_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_media_addon_choices_pkey" PRIMARY KEY("media_id","choice_id")
);
--> statement-breakpoint
CREATE TABLE "product_media_files" (
	"key" text PRIMARY KEY,
	"media_id" uuid NOT NULL,
	"frame_id" uuid,
	"kind" "media_file_kind" NOT NULL,
	"format" "media_file_format" NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_media_files_width_positive" CHECK ("width" > 0),
	CONSTRAINT "product_media_files_height_positive" CHECK ("height" > 0)
);
--> statement-breakpoint
CREATE TABLE "product_media_sources" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"media_id" uuid NOT NULL,
	"role" "media_source_role" NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"key" text UNIQUE,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_media_sources_media_id_role_position_unique" UNIQUE("media_id","role","position"),
	CONSTRAINT "product_media_sources_position_not_negative" CHECK ("position" >= 0),
	CONSTRAINT "product_media_sources_size_positive" CHECK ("size" > 0)
);
--> statement-breakpoint
CREATE TABLE "product_media_translations" (
	"media_id" uuid,
	"locale" "locale",
	"alt" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_media_translations_pkey" PRIMARY KEY("media_id","locale"),
	CONSTRAINT "product_media_translations_alt_not_empty" CHECK ("alt" <> '')
);
--> statement-breakpoint
CREATE INDEX "product_media_product_id_index" ON "product_media" ("product_id");--> statement-breakpoint
CREATE INDEX "product_media_variant_id_index" ON "product_media" ("variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "product_media_primary_unique" ON "product_media" ("product_id") WHERE "is_primary";--> statement-breakpoint
CREATE INDEX "product_media_addon_choices_choice_id_index" ON "product_media_addon_choices" ("choice_id");--> statement-breakpoint
CREATE INDEX "product_media_files_media_id_index" ON "product_media_files" ("media_id");--> statement-breakpoint
CREATE INDEX "product_media_files_frame_id_index" ON "product_media_files" ("frame_id");--> statement-breakpoint
ALTER TABLE "product_media" ADD CONSTRAINT "product_media_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "product_media" ADD CONSTRAINT "product_media_variant_id_product_variants_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "product_media_addon_choices" ADD CONSTRAINT "product_media_addon_choices_media_id_product_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "product_media"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_media_addon_choices" ADD CONSTRAINT "product_media_addon_choices_choice_id_fkey" FOREIGN KEY ("choice_id") REFERENCES "product_addon_choices"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_media_files" ADD CONSTRAINT "product_media_files_media_id_product_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "product_media"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_media_files" ADD CONSTRAINT "product_media_files_frame_id_product_media_sources_id_fkey" FOREIGN KEY ("frame_id") REFERENCES "product_media_sources"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_media_sources" ADD CONSTRAINT "product_media_sources_media_id_product_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "product_media"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_media_translations" ADD CONSTRAINT "product_media_translations_media_id_product_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "product_media"("id") ON DELETE CASCADE;