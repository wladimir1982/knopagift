CREATE TYPE "admin_challenge_purpose" AS ENUM('registration', 'authentication', 'step_up');--> statement-breakpoint
CREATE TABLE "admin_enrolment_tokens" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"admin_id" uuid NOT NULL,
	"secret_hash" bytea NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_enrolment_tokens_secret_hash_length" CHECK (octet_length("secret_hash") = 32)
);
--> statement-breakpoint
CREATE TABLE "admin_passkeys" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"admin_id" uuid NOT NULL,
	"credential_id" text NOT NULL UNIQUE,
	"public_key" bytea NOT NULL,
	"counter" bigint DEFAULT 0 NOT NULL,
	"transports" text[] DEFAULT '{}'::text[] NOT NULL,
	"backed_up" boolean NOT NULL,
	"label" text NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_passkeys_counter_not_negative" CHECK ("counter" >= 0),
	CONSTRAINT "admin_passkeys_credential_id_not_empty" CHECK ("credential_id" <> ''),
	CONSTRAINT "admin_passkeys_label_not_empty" CHECK ("label" <> '')
);
--> statement-breakpoint
CREATE TABLE "admin_sessions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"admin_id" uuid NOT NULL,
	"secret_hash" bytea NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"step_up_at" timestamp with time zone,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_sessions_secret_hash_length" CHECK (octet_length("secret_hash") = 32)
);
--> statement-breakpoint
CREATE TABLE "admin_webauthn_challenges" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"challenge" text NOT NULL UNIQUE,
	"purpose" "admin_challenge_purpose" NOT NULL,
	"admin_id" uuid,
	"session_id" uuid,
	"enrolment_token_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_webauthn_challenges_binding" CHECK (CASE "purpose"
        WHEN 'authentication' THEN "admin_id" IS NULL AND "session_id" IS NULL AND "enrolment_token_id" IS NULL
        WHEN 'step_up' THEN "admin_id" IS NOT NULL AND "session_id" IS NOT NULL AND "enrolment_token_id" IS NULL
        WHEN 'registration' THEN "admin_id" IS NOT NULL AND ("session_id" IS NULL) <> ("enrolment_token_id" IS NULL)
        ELSE false
      END)
);
--> statement-breakpoint
CREATE TABLE "admins" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"email" text NOT NULL UNIQUE,
	"display_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admins_email_lower_case" CHECK ("email" = lower("email")),
	CONSTRAINT "admins_email_not_empty" CHECK ("email" <> ''),
	CONSTRAINT "admins_display_name_not_empty" CHECK ("display_name" <> '')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "admin_enrolment_tokens_one_unused_per_admin" ON "admin_enrolment_tokens" ("admin_id") WHERE "used_at" IS NULL;--> statement-breakpoint
CREATE INDEX "admin_passkeys_admin_id_index" ON "admin_passkeys" ("admin_id");--> statement-breakpoint
CREATE INDEX "admin_sessions_admin_id_index" ON "admin_sessions" ("admin_id");--> statement-breakpoint
CREATE INDEX "admin_sessions_expires_at_index" ON "admin_sessions" ("expires_at");--> statement-breakpoint
CREATE INDEX "admin_webauthn_challenges_expires_at_index" ON "admin_webauthn_challenges" ("expires_at");--> statement-breakpoint
ALTER TABLE "admin_enrolment_tokens" ADD CONSTRAINT "admin_enrolment_tokens_admin_id_admins_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "admins"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "admin_passkeys" ADD CONSTRAINT "admin_passkeys_admin_id_admins_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "admins"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "admin_sessions" ADD CONSTRAINT "admin_sessions_admin_id_admins_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "admins"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "admin_webauthn_challenges" ADD CONSTRAINT "admin_webauthn_challenges_admin_id_admins_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "admins"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "admin_webauthn_challenges" ADD CONSTRAINT "admin_webauthn_challenges_session_id_admin_sessions_id_fkey" FOREIGN KEY ("session_id") REFERENCES "admin_sessions"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "admin_webauthn_challenges" ADD CONSTRAINT "admin_webauthn_challenges_enrolment_token_id_fkey" FOREIGN KEY ("enrolment_token_id") REFERENCES "admin_enrolment_tokens"("id") ON DELETE CASCADE;