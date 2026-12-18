CREATE TABLE "admin_device_codes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"admin_id" uuid NOT NULL UNIQUE,
	"code_hash" bytea NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"used_at" timestamp with time zone,
	"ticket_hash" bytea,
	"ticket_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_device_codes_code_hash_length" CHECK (octet_length("code_hash") = 32),
	CONSTRAINT "admin_device_codes_ticket_hash_length" CHECK (octet_length("ticket_hash") = 32),
	CONSTRAINT "admin_device_codes_attempts_range" CHECK ("attempts" BETWEEN 0 AND 5),
	CONSTRAINT "admin_device_codes_ticket_with_use" CHECK (("used_at" IS NULL) = ("ticket_hash" IS NULL) AND ("used_at" IS NULL) = ("ticket_expires_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "admin_webauthn_challenges" ADD COLUMN "device_code_id" uuid;--> statement-breakpoint
ALTER TABLE "admin_device_codes" ADD CONSTRAINT "admin_device_codes_admin_id_admins_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "admins"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "admin_webauthn_challenges" ADD CONSTRAINT "admin_webauthn_challenges_device_code_id_fkey" FOREIGN KEY ("device_code_id") REFERENCES "admin_device_codes"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "admin_webauthn_challenges" DROP CONSTRAINT "admin_webauthn_challenges_binding", ADD CONSTRAINT "admin_webauthn_challenges_binding" CHECK (CASE "purpose"
        WHEN 'authentication' THEN "admin_id" IS NULL AND num_nonnulls("session_id", "enrolment_token_id", "device_code_id") = 0
        WHEN 'step_up' THEN "admin_id" IS NOT NULL AND "session_id" IS NOT NULL AND num_nonnulls("enrolment_token_id", "device_code_id") = 0
        WHEN 'registration' THEN "admin_id" IS NOT NULL AND num_nonnulls("session_id", "enrolment_token_id", "device_code_id") = 1
        ELSE false
      END);