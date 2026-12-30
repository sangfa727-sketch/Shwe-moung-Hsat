-- Expose only migration history metadata to the authenticated API runtime.
-- Use a dedicated NOLOGIN owner so SECURITY DEFINER never runs as the privileged
-- migration executor. The owner receives only the schema/table access required
-- by this fixed, argument-free, read-only function.
DO $migration_status_owner$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smh_migration_status_reader') THEN
    RAISE EXCEPTION 'smh_migration_status_reader already exists; review it before applying migration 0015';
  END IF;
  EXECUTE 'CREATE ROLE smh_migration_status_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS';
END;
$migration_status_owner$;

GRANT USAGE, CREATE ON SCHEMA private TO smh_migration_status_reader;
GRANT SELECT ON TABLE public.schema_migrations TO smh_migration_status_reader;

CREATE OR REPLACE FUNCTION private.get_migration_status()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT jsonb_build_object(
    'latestVersion', COALESCE(MAX(version), 0),
    'migrations', COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'version', version,
          'name', name,
          'appliedAt', applied_at,
          'checksumPresent', checksum_sha256 IS NOT NULL
        ) ORDER BY version
      ),
      '[]'::jsonb
    )
  )
  FROM public.schema_migrations;
$function$;

-- Set the intended ACL before transferring ownership. The executor temporarily
-- joins the dedicated role only to satisfy PostgreSQL's ALTER OWNER membership rule.
REVOKE ALL ON FUNCTION private.get_migration_status() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.get_migration_status() TO smh_api_runtime;
GRANT smh_migration_status_reader TO CURRENT_USER;
ALTER FUNCTION private.get_migration_status() OWNER TO smh_migration_status_reader;
REVOKE smh_migration_status_reader FROM CURRENT_USER;
REVOKE CREATE ON SCHEMA private FROM smh_migration_status_reader;

INSERT INTO public.schema_migrations(version, name)
VALUES (15, 'migration_status_read_function')
ON CONFLICT (version) DO NOTHING;
