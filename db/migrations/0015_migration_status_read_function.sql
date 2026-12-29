-- Expose only migration history metadata to the authenticated API runtime.
-- The SECURITY DEFINER function is deliberately read-only and returns no SQL text or secrets.
CREATE OR REPLACE FUNCTION private.get_migration_status()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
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

REVOKE ALL ON FUNCTION private.get_migration_status() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.get_migration_status() TO smh_api_runtime;

INSERT INTO public.schema_migrations(version, name)
VALUES (15, 'migration_status_read_function')
ON CONFLICT (version) DO NOTHING;
