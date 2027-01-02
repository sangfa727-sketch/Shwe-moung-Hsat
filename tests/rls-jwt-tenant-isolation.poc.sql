\set ON_ERROR_STOP on
DROP TABLE IF EXISTS public.rls_poc_rows CASCADE;
DROP FUNCTION IF EXISTS public.rls_poc_owner_probe() CASCADE;
DROP ROLE IF EXISTS smh_rls_runtime;
DROP ROLE IF EXISTS smh_rls_owner;
CREATE ROLE smh_rls_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE smh_rls_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE TABLE public.rls_poc_rows (id integer PRIMARY KEY, tenant_id uuid NOT NULL, payload text NOT NULL);
ALTER TABLE public.rls_poc_rows OWNER TO smh_rls_owner;
ALTER TABLE public.rls_poc_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rls_poc_rows FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_select ON public.rls_poc_rows FOR SELECT TO smh_rls_runtime
  USING (tenant_id = nullif(current_setting('request.jwt.claim.tenant_id', true), '')::uuid);
CREATE POLICY tenant_isolation_insert ON public.rls_poc_rows FOR INSERT TO smh_rls_runtime
  WITH CHECK (tenant_id = nullif(current_setting('request.jwt.claim.tenant_id', true), '')::uuid);
CREATE POLICY tenant_isolation_update ON public.rls_poc_rows FOR UPDATE TO smh_rls_runtime
  USING (tenant_id = nullif(current_setting('request.jwt.claim.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('request.jwt.claim.tenant_id', true), '')::uuid);
CREATE POLICY tenant_isolation_delete ON public.rls_poc_rows FOR DELETE TO smh_rls_runtime
  USING (tenant_id = nullif(current_setting('request.jwt.claim.tenant_id', true), '')::uuid);
GRANT USAGE ON SCHEMA public TO smh_rls_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rls_poc_rows TO smh_rls_runtime;
INSERT INTO public.rls_poc_rows VALUES
  (1, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'tenant-a'),
  (2, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'tenant-b');
CREATE FUNCTION public.rls_poc_owner_probe() RETURNS text LANGUAGE sql SECURITY DEFINER
  SET search_path = pg_catalog AS $$ SELECT 'owner-only'::text $$;
ALTER FUNCTION public.rls_poc_owner_probe() OWNER TO smh_rls_owner;
REVOKE ALL ON FUNCTION public.rls_poc_owner_probe() FROM PUBLIC;
DO $$
BEGIN
  IF (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = 'smh_rls_runtime') THEN
    RAISE EXCEPTION 'runtime unexpectedly has SUPERUSER or BYPASSRLS';
  END IF;
  IF pg_has_role('smh_rls_runtime', 'smh_rls_owner', 'MEMBER') THEN
    RAISE EXCEPTION 'runtime unexpectedly has owner-role membership';
  END IF;
  IF has_function_privilege('smh_rls_runtime', 'public.rls_poc_owner_probe()', 'EXECUTE') THEN
    RAISE EXCEPTION 'runtime unexpectedly can execute owner SECURITY DEFINER probe';
  END IF;
END
$$;
BEGIN;
SET ROLE smh_rls_runtime;
SELECT set_config('request.jwt.claim.tenant_id', '', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM public.rls_poc_rows) <> 0 THEN
    RAISE EXCEPTION 'missing tenant context exposed rows';
  END IF;
END
$$;
SELECT set_config('request.jwt.claim.tenant_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
DO $$
DECLARE visible_count integer;
DECLARE changed_count integer;
BEGIN
  SELECT count(*) INTO visible_count FROM public.rls_poc_rows;
  IF visible_count <> 1 THEN RAISE EXCEPTION 'Tenant A expected 1 visible row, got %', visible_count; END IF;
  UPDATE public.rls_poc_rows SET payload = 'tampered-by-a' WHERE tenant_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  GET DIAGNOSTICS changed_count = ROW_COUNT;
  IF changed_count <> 0 THEN RAISE EXCEPTION 'Tenant A modified Tenant B row'; END IF;
  DELETE FROM public.rls_poc_rows WHERE tenant_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  GET DIAGNOSTICS changed_count = ROW_COUNT;
  IF changed_count <> 0 THEN RAISE EXCEPTION 'Tenant A deleted Tenant B row'; END IF;
  BEGIN
    UPDATE public.rls_poc_rows
      SET tenant_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
      WHERE id = 1;
    RAISE EXCEPTION 'tenant reassignment unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.rls_poc_rows VALUES (3, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'cross-tenant-write');
    RAISE EXCEPTION 'cross-tenant INSERT unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$$;
-- Expected negative control: a SQL-capable role can forge this ordinary GUC.
SELECT set_config('request.jwt.claim.tenant_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM public.rls_poc_rows) <> 1 THEN
    RAISE EXCEPTION 'expected mutable-GUC negative control to reproduce the trust gap';
  END IF;
END
$$;
SELECT set_config('request.jwt.claim.tenant_id', 'not-a-uuid', true);
DO $$
BEGIN
  BEGIN
    PERFORM count(*) FROM public.rls_poc_rows;
    RAISE EXCEPTION 'malformed tenant context unexpectedly passed';
  EXCEPTION WHEN invalid_text_representation THEN NULL;
  END;
END
$$;
ROLLBACK;
DO $$
BEGIN
  IF (SELECT count(*) FROM public.rls_poc_rows) <> 2 THEN
    RAISE EXCEPTION 'test transaction did not roll back cleanly';
  END IF;
END
$$;
DROP TABLE public.rls_poc_rows;
DROP FUNCTION public.rls_poc_owner_probe();
DROP OWNED BY smh_rls_runtime;
DROP OWNED BY smh_rls_owner;
DROP ROLE smh_rls_runtime;
DROP ROLE smh_rls_owner;
\echo 'RLS POC PASS: tenant isolation and least privilege verified; mutable-GUC impersonation reproduced as a trust-boundary failure.'
