// Admin authentication tables (ADR-0006, #50, #51): admins, their passkeys, sessions, one-time
// enrolment tokens, e-mail codes for a new device, and WebAuthn challenges. Customer accounts get
// their own tables in E4 (ADR-0004: admin and customer sessions never share a table).
//
// Secrets are never stored. A session or enrolment token is `<row id>.<secret>`: the row is found by
// its id and the SHA-256 hash of the secret is compared in constant time (src/admin-auth/tokens.ts),
// so a database dump cannot be used to sign in.
import { ADMIN_CHALLENGE_PURPOSES } from "@knopagift/contracts";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  bytea,
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  snakeCase,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  MAX_DEVICE_CODE_ATTEMPTS,
  MAX_DEVICE_TICKET_OPTIONS,
} from "../../admin-auth/session-policy";
import { id, timestamps, timestamptz } from "../columns";

/** Length in bytes of a SHA-256 hash (and of an HMAC-SHA-256). */
const SHA256_BYTES = 32;

export const adminChallengePurposeEnum = pgEnum(
  "admin_challenge_purpose",
  ADMIN_CHALLENGE_PURPOSES,
);

/** Admin accounts. Created only by the CLI (`pnpm --filter api admin:create`), never over HTTP. */
export const admins = snakeCase.table(
  "admins",
  {
    id: id(),
    /** Lower-case; unique, so the CLI can find an admin by it. */
    email: text().notNull().unique(),
    displayName: text().notNull(),
    /**
     * Set when codes for a new device were guessed wrong too often (ADR-0006, notes #51): until
     * then no code is e-mailed. Enrolment links from the CLI are never blocked by it.
     */
    deviceCodesLockedUntil: timestamptz(),
    ...timestamps(),
  },
  (table) => [
    check("admins_email_lower_case", sql`${table.email} = lower(${table.email})`),
    check("admins_email_not_empty", sql`${table.email} <> ''`),
    check("admins_display_name_not_empty", sql`${table.displayName} <> ''`),
  ],
);

/** WebAuthn credentials (passkeys). An admin signs in only with one of these. */
export const adminPasskeys = snakeCase.table(
  "admin_passkeys",
  {
    id: id(),
    adminId: uuid()
      .notNull()
      .references(() => admins.id, { onDelete: "cascade" }),
    /** The credential id chosen by the authenticator, base64url. */
    credentialId: text().notNull().unique(),
    /** COSE-encoded public key. */
    publicKey: bytea().notNull(),
    /** Signature counter: 0 for synced passkeys; otherwise it must grow with every use. */
    counter: bigint({ mode: "number" }).notNull().default(0),
    /** How the browser can reach the authenticator (`internal`, `hybrid`, `usb`, …). */
    transports: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Synced to a cloud keychain (iCloud, Google Password Manager). */
    backedUp: boolean().notNull(),
    /** Shown in the admin settings; chosen by the admin app at registration, renamable. */
    label: text().notNull(),
    lastUsedAt: timestamptz(),
    ...timestamps(),
  },
  (table) => [
    check("admin_passkeys_counter_not_negative", sql`${table.counter} >= 0`),
    check("admin_passkeys_credential_id_not_empty", sql`${table.credentialId} <> ''`),
    check("admin_passkeys_label_not_empty", sql`${table.label} <> ''`),
    index().on(table.adminId),
  ],
);

/** Signed-in browsers. Deleting a row signs that browser out at once. */
export const adminSessions = snakeCase.table(
  "admin_sessions",
  {
    id: id(),
    adminId: uuid()
      .notNull()
      .references(() => admins.id, { onDelete: "cascade" }),
    /** SHA-256 of the token's secret part; the token itself is only in the cookie. */
    secretHash: bytea().notNull(),
    expiresAt: timestamptz().notNull(),
    lastUsedAt: timestamptz().notNull().defaultNow(),
    /** The last passkey confirmation (sign-in or step-up); sensitive actions need a recent one. */
    stepUpAt: timestamptz(),
    /** A short description such as "Safari / iOS", never the full User-Agent header. */
    userAgent: text(),
    ...timestamps(),
  },
  (table) => [
    check(
      "admin_sessions_secret_hash_length",
      sql`octet_length(${table.secretHash}) = ${sql.raw(String(SHA256_BYTES))}`,
    ),
    index().on(table.adminId),
    index().on(table.expiresAt),
  ],
);

/**
 * One-time enrolment links issued by the CLI (valid 24 hours). An admin has at most one unused
 * token: issuing a new one deletes the old one, and a partial unique index makes that a rule.
 */
export const adminEnrolmentTokens = snakeCase.table(
  "admin_enrolment_tokens",
  {
    id: id(),
    adminId: uuid()
      .notNull()
      .references(() => admins.id, { onDelete: "cascade" }),
    /** SHA-256 of the token's secret part. */
    secretHash: bytea().notNull(),
    expiresAt: timestamptz().notNull(),
    /** Set when a passkey is enrolled with the token; it can never be used again. */
    usedAt: timestamptz(),
    ...timestamps(),
  },
  (table) => [
    check(
      "admin_enrolment_tokens_secret_hash_length",
      sql`octet_length(${table.secretHash}) = ${sql.raw(String(SHA256_BYTES))}`,
    ),
    uniqueIndex("admin_enrolment_tokens_one_unused_per_admin")
      .on(table.adminId)
      .where(sql`${table.usedAt} IS NULL`),
  ],
);

/**
 * E-mail codes that let an admin register a passkey on a new device (ADR-0006, notes #51). At most
 * one row per admin: requesting a new code deletes the previous one, with its ticket.
 *
 * The 6-digit code is stored as an HMAC keyed with ADMIN_CODE_SECRET, not a plain hash: a million
 * possible codes are brute-forced from a dump in seconds. A correct code is used up (`used_at`) and
 * exchanged for a ticket, a `<row id>.<secret>` token like the others, that finishes the enrolment;
 * the row is deleted when the passkey is saved.
 */
export const adminDeviceCodes = snakeCase.table(
  "admin_device_codes",
  {
    id: id(),
    adminId: uuid()
      .notNull()
      .unique()
      .references(() => admins.id, { onDelete: "cascade" }),
    /** HMAC-SHA-256 of the code (src/admin-auth/device-codes.ts). */
    codeHash: bytea().notNull(),
    expiresAt: timestamptz().notNull(),
    /** Comparisons made, counted before each one; at most 5. */
    attempts: integer().notNull().default(0),
    /** Set when the right code was entered; it can never be entered again. */
    usedAt: timestamptz(),
    /** SHA-256 of the ticket's secret part; set together with `used_at`. */
    ticketHash: bytea(),
    ticketExpiresAt: timestamptz(),
    /** New registration options the ticket asked for (device-code/options); at most 5. */
    ticketOptionsIssued: integer().notNull().default(0),
    ...timestamps(),
  },
  (table) => [
    check(
      "admin_device_codes_code_hash_length",
      sql`octet_length(${table.codeHash}) = ${sql.raw(String(SHA256_BYTES))}`,
    ),
    check(
      "admin_device_codes_ticket_hash_length",
      sql`octet_length(${table.ticketHash}) = ${sql.raw(String(SHA256_BYTES))}`,
    ),
    check(
      "admin_device_codes_attempts_range",
      sql`${table.attempts} BETWEEN 0 AND ${sql.raw(String(MAX_DEVICE_CODE_ATTEMPTS))}`,
    ),
    check(
      "admin_device_codes_ticket_options_range",
      sql`${table.ticketOptionsIssued} BETWEEN 0 AND ${sql.raw(String(MAX_DEVICE_TICKET_OPTIONS))}`,
    ),
    check(
      "admin_device_codes_ticket_with_use",
      sql`(${table.usedAt} IS NULL) = (${table.ticketHash} IS NULL) AND (${table.usedAt} IS NULL) = (${table.ticketExpiresAt} IS NULL)`,
    ),
  ],
);

/**
 * One row per wrong guess of an e-mail code, whatever later happens to the code (used up, replaced
 * by a new one, expired). Kept apart from admin_device_codes, whose rows a new code deletes: 15
 * within 24 hours lock new codes for 24 hours (admins.device_codes_locked_until). Rows that left
 * the window are deleted when the admin's next guess is recorded.
 */
export const adminDeviceCodeFailures = snakeCase.table(
  "admin_device_code_failures",
  {
    id: id(),
    adminId: uuid()
      .notNull()
      .references(() => admins.id, { onDelete: "cascade" }),
    failedAt: timestamptz().notNull(),
    ...timestamps(),
  },
  (table) => [index().on(table.adminId, table.failedAt)],
);

/**
 * Outstanding WebAuthn challenges: single-use, valid 5 minutes. Each is bound to its purpose and,
 * where known, to the admin, the session, the enrolment token and the device code, so a challenge
 * from one ceremony never verifies another. Verification deletes the row first (DELETE … RETURNING), so a challenge
 * cannot be replayed even when the verification then fails.
 */
export const adminWebauthnChallenges = snakeCase.table(
  "admin_webauthn_challenges",
  {
    id: id(),
    /** The challenge sent to the browser, base64url; it comes back inside clientDataJSON. */
    challenge: text().notNull().unique(),
    purpose: adminChallengePurposeEnum().notNull(),
    /** NULL only for sign-in, where the admin is not known until the passkey answers. */
    adminId: uuid().references(() => admins.id, { onDelete: "cascade" }),
    /** Step-up, and a passkey added from a signed-in session: the session that asked. */
    sessionId: uuid().references(() => adminSessions.id, { onDelete: "cascade" }),
    /** Enrolment with a link: the token that asked. */
    enrolmentTokenId: uuid(),
    /** Enrolment with an e-mail code: the code whose ticket asked. */
    deviceCodeId: uuid(),
    expiresAt: timestamptz().notNull(),
    ...timestamps(),
  },
  (table) => [
    // Named here: the generated name is longer than PostgreSQL allows, so Drizzle would hash it.
    foreignKey({
      name: "admin_webauthn_challenges_enrolment_token_id_fkey",
      columns: [table.enrolmentTokenId],
      foreignColumns: [adminEnrolmentTokens.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "admin_webauthn_challenges_device_code_id_fkey",
      columns: [table.deviceCodeId],
      foreignColumns: [adminDeviceCodes.id],
    }).onDelete("cascade"),
    check(
      "admin_webauthn_challenges_binding",
      sql`CASE ${table.purpose}
        WHEN 'authentication' THEN ${table.adminId} IS NULL AND num_nonnulls(${table.sessionId}, ${table.enrolmentTokenId}, ${table.deviceCodeId}) = 0
        WHEN 'step_up' THEN ${table.adminId} IS NOT NULL AND ${table.sessionId} IS NOT NULL AND num_nonnulls(${table.enrolmentTokenId}, ${table.deviceCodeId}) = 0
        WHEN 'registration' THEN ${table.adminId} IS NOT NULL AND num_nonnulls(${table.sessionId}, ${table.enrolmentTokenId}, ${table.deviceCodeId}) = 1
        ELSE false
      END`,
    ),
    index().on(table.expiresAt),
  ],
);
