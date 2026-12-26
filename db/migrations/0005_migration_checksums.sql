-- Add SHA-256 source fingerprints to migration history.
-- The runner backfills fingerprints for all applied migrations in the same transaction.
ALTER TABLE public.schema_migrations
  ADD COLUMN checksum_sha256 text;

ALTER TABLE public.schema_migrations
  ADD CONSTRAINT schema_migrations_checksum_sha256_format
  CHECK (checksum_sha256 IS NULL OR checksum_sha256 ~ '^[a-f0-9]{64}$');

INSERT INTO public.schema_migrations(version, name)
VALUES (5, 'migration_checksums')
ON CONFLICT (version) DO NOTHING;
