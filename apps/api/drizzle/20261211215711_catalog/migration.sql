CREATE TYPE "currency" AS ENUM('PLN', 'EUR');--> statement-breakpoint
CREATE TYPE "locale" AS ENUM('pl', 'en', 'uk');--> statement-breakpoint
CREATE TYPE "availability" AS ENUM('in_stock', 'one_of_a_kind', 'made_to_order', 'on_request');--> statement-breakpoint
CREATE TYPE "product_status" AS ENUM('draft', 'published', 'hidden', 'archived');--> statement-breakpoint
CREATE TYPE "stock_movement_reason" AS ENUM('order', 'fair_taken', 'fair_returned', 'fair_sold', 'adjustment');--> statement-breakpoint
CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"parent_id" uuid,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "categories_not_own_parent" CHECK ("parent_id" <> "id"),
	CONSTRAINT "categories_position_not_negative" CHECK ("position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "category_translations" (
	"category_id" uuid,
	"locale" "locale",
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text,
	"seo_title" text,
	"seo_description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "category_translations_pkey" PRIMARY KEY("category_id","locale"),
	CONSTRAINT "category_translations_locale_slug_unique" UNIQUE("locale","slug"),
	CONSTRAINT "category_translations_name_not_empty" CHECK ("name" <> ''),
	CONSTRAINT "category_translations_slug_not_empty" CHECK ("slug" <> '')
);
--> statement-breakpoint
CREATE TABLE "collection_translations" (
	"collection_id" uuid,
	"locale" "locale",
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text,
	"seo_title" text,
	"seo_description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "collection_translations_pkey" PRIMARY KEY("collection_id","locale"),
	CONSTRAINT "collection_translations_locale_slug_unique" UNIQUE("locale","slug"),
	CONSTRAINT "collection_translations_name_not_empty" CHECK ("name" <> ''),
	CONSTRAINT "collection_translations_slug_not_empty" CHECK ("slug" <> '')
);
--> statement-breakpoint
CREATE TABLE "collections" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"season" text,
	"active_from" timestamp with time zone,
	"active_to" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "collections_season_not_empty" CHECK ("season" <> ''),
	CONSTRAINT "collections_active_range" CHECK ("active_from" IS NULL OR "active_to" IS NULL OR "active_from" < "active_to")
);
--> statement-breakpoint
CREATE TABLE "product_collections" (
	"product_id" uuid,
	"collection_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_collections_pkey" PRIMARY KEY("product_id","collection_id")
);
--> statement-breakpoint
CREATE TABLE "product_translations" (
	"product_id" uuid,
	"locale" "locale",
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text,
	"seo_title" text,
	"seo_description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_translations_pkey" PRIMARY KEY("product_id","locale"),
	CONSTRAINT "product_translations_locale_slug_unique" UNIQUE("locale","slug"),
	CONSTRAINT "product_translations_name_not_empty" CHECK ("name" <> ''),
	CONSTRAINT "product_translations_slug_not_empty" CHECK ("slug" <> '')
);
--> statement-breakpoint
CREATE TABLE "product_variant_translations" (
	"variant_id" uuid,
	"locale" "locale",
	"label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_variant_translations_pkey" PRIMARY KEY("variant_id","locale"),
	CONSTRAINT "product_variant_translations_label_not_empty" CHECK ("label" <> '')
);
--> statement-breakpoint
CREATE TABLE "product_variants" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"product_id" uuid NOT NULL,
	"sku" text UNIQUE,
	"price_amount" integer NOT NULL,
	"currency" "currency" DEFAULT 'PLN'::"currency" NOT NULL,
	"stock" integer,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_variants_price_not_negative" CHECK ("price_amount" >= 0),
	CONSTRAINT "product_variants_stock_not_negative" CHECK ("stock" >= 0),
	CONSTRAINT "product_variants_sku_not_empty" CHECK ("sku" <> ''),
	CONSTRAINT "product_variants_position_not_negative" CHECK ("position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"status" "product_status" DEFAULT 'draft'::"product_status" NOT NULL,
	"availability" "availability" NOT NULL,
	"lead_time_days" integer,
	"category_id" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_category_unless_draft_or_archived" CHECK ("status" IN ('draft', 'archived') OR "category_id" IS NOT NULL),
	CONSTRAINT "products_lead_time" CHECK ("lead_time_days" IS NULL OR ("availability" = 'made_to_order' AND "lead_time_days" > 0)),
	CONSTRAINT "products_archived_at" CHECK (("status" = 'archived') = ("archived_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "stock_movements" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"variant_id" uuid NOT NULL,
	"delta" integer NOT NULL,
	"reason" "stock_movement_reason" NOT NULL,
	"reference_id" uuid,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_movements_delta_not_zero" CHECK ("delta" <> 0)
);
--> statement-breakpoint
CREATE INDEX "categories_parent_id_index" ON "categories" ("parent_id");--> statement-breakpoint
CREATE INDEX "product_collections_collection_id_index" ON "product_collections" ("collection_id");--> statement-breakpoint
CREATE INDEX "product_variants_product_id_index" ON "product_variants" ("product_id");--> statement-breakpoint
CREATE INDEX "products_category_id_index" ON "products" ("category_id");--> statement-breakpoint
CREATE INDEX "stock_movements_variant_id_created_at_index" ON "stock_movements" ("variant_id","created_at");--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_id_categories_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "categories"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "category_translations" ADD CONSTRAINT "category_translations_category_id_categories_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "collection_translations" ADD CONSTRAINT "collection_translations_collection_id_collections_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_collections" ADD CONSTRAINT "product_collections_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_collections" ADD CONSTRAINT "product_collections_collection_id_collections_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "product_translations" ADD CONSTRAINT "product_translations_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_variant_translations" ADD CONSTRAINT "product_variant_translations_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_product_id_products_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_categories_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_variant_id_product_variants_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT;--> statement-breakpoint
-- Hand-written (ADR-0005): stock_movements is an append-only log. Row triggers do not fire on
-- TRUNCATE, which only the local seed reset uses. feature_not_supported (0A000), so the error is
-- never mistaken for a foreign key RESTRICT (23001).
CREATE FUNCTION "stock_movements_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION 'stock_movements is append-only: % is not allowed', TG_OP
		USING ERRCODE = 'feature_not_supported';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "stock_movements_append_only" BEFORE UPDATE OR DELETE ON "stock_movements" FOR EACH ROW EXECUTE FUNCTION "stock_movements_append_only"();
