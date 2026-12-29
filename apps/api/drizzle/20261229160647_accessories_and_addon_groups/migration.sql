CREATE TYPE "product_kind" AS ENUM('product', 'accessory');--> statement-breakpoint
CREATE TABLE "product_addon_choices" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"group_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_addon_choices_group_id_variant_id_unique" UNIQUE("group_id","variant_id"),
	CONSTRAINT "product_addon_choices_position_not_negative" CHECK ("position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "product_addon_group_translations" (
	"group_id" uuid,
	"locale" "locale",
	"label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_addon_group_translations_pkey" PRIMARY KEY("group_id","locale"),
	CONSTRAINT "product_addon_group_translations_label_not_empty" CHECK ("label" <> '')
);
--> statement-breakpoint
CREATE TABLE "product_addon_groups" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"product_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"max_choices" integer DEFAULT 1 NOT NULL,
	"max_quantity" integer DEFAULT 1 NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_addon_groups_position_not_negative" CHECK ("position" >= 0),
	CONSTRAINT "product_addon_groups_max_choices_positive" CHECK ("max_choices" >= 1),
	CONSTRAINT "product_addon_groups_max_quantity_positive" CHECK ("max_quantity" >= 1)
);
--> statement-breakpoint
ALTER TABLE "product_translations" ADD COLUMN "story" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "kind" "product_kind" DEFAULT 'product'::"product_kind" NOT NULL;--> statement-breakpoint
CREATE INDEX "product_addon_choices_variant_id_index" ON "product_addon_choices" ("variant_id");--> statement-breakpoint
CREATE INDEX "product_addon_groups_product_id_index" ON "product_addon_groups" ("product_id");--> statement-breakpoint
ALTER TABLE "product_addon_choices" ADD CONSTRAINT "product_addon_choices_group_id_product_addon_groups_id_fkey" FOREIGN KEY ("group_id") REFERENCES "product_addon_groups"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_addon_choices" ADD CONSTRAINT "product_addon_choices_variant_id_product_variants_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "product_addon_group_translations" ADD CONSTRAINT "product_addon_group_translations_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "product_addon_groups"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_addon_groups" ADD CONSTRAINT "product_addon_groups_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_translations" ADD CONSTRAINT "product_translations_story_not_empty" CHECK ("story" <> '');--> statement-breakpoint
ALTER TABLE "products" DROP CONSTRAINT "products_category_unless_draft_or_archived", ADD CONSTRAINT "products_category_unless_draft_or_archived" CHECK ("kind" = 'accessory' OR "status" IN ('draft', 'archived') OR "category_id" IS NOT NULL);