-- Search extensions (ADR-0005). PostgreSQL has no Polish or Ukrainian stemmer, so search relies on
-- unaccent (ignore diacritics: ą, ł, ż…) and pg_trgm (typo-tolerant trigram matching).
-- Both ship with the official postgres image and are trusted extensions: a role with CREATE on the
-- database can enable them without superuser rights, as managed hosting (ADR-0008) usually needs.
CREATE EXTENSION IF NOT EXISTS unaccent;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;
