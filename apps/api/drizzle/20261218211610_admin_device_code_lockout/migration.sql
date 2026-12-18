CREATE TABLE "admin_device_code_exhaustions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"admin_id" uuid NOT NULL,
	"exhausted_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "admin_device_codes" ADD COLUMN "ticket_options_issued" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "admins" ADD COLUMN "device_codes_locked_until" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "admin_device_code_exhaustions_admin_id_exhausted_at_index" ON "admin_device_code_exhaustions" ("admin_id","exhausted_at");--> statement-breakpoint
ALTER TABLE "admin_device_code_exhaustions" ADD CONSTRAINT "admin_device_code_exhaustions_admin_id_admins_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "admins"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "admin_device_codes" ADD CONSTRAINT "admin_device_codes_ticket_options_range" CHECK ("ticket_options_issued" BETWEEN 0 AND 5);