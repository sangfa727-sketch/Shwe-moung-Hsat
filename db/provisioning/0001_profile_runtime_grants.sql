-- Separate privileged provisioning step; NOT an application migration.
-- Development-only rehearsal artifact. No credentials are created or stored.
-- Current API scope: GET /v1/me and PATCH /v1/me only.
-- Execute as a privileged operator in one session with ON_ERROR_STOP enabled.
-- The explicit transaction ensures a failed preflight/revoke/grant/assertion rolls back.

BEGIN;

-- This is a pre-v6-only provisioning operation. Check history before any
-- privilege/schema mutation; missing or unreadable history fails closed.
DO $migration_history_guard$
DECLARE
  version_six_count integer;
  version_six_name text;
BEGIN
  IF to_regclass('public.schema_migrations') IS NULL THEN
    RAISE EXCEPTION 'Migration history public.schema_migrations is missing; refusing provisioning';
  END IF;

  SELECT count(*), min(name)
    INTO version_six_count, version_six_name
  FROM public.schema_migrations
  WHERE version = 6;

  IF version_six_count > 0 THEN
    IF version_six_count <> 1 OR version_six_name IS DISTINCT FROM 'signed_customer_bootstrap' THEN
      RAISE EXCEPTION 'Migration history version 6 has an unexpected name or duplicate entry; refusing provisioning';
    END IF;
    RAISE EXCEPTION 'Migration 0006 signed_customer_bootstrap is applied; legacy provisioning is permanently disabled';
  END IF;

  IF EXISTS (SELECT 1 FROM public.schema_migrations WHERE version > 6) THEN
    RAISE EXCEPTION 'Migration history is beyond the supported pre-v6 provisioning stage';
  END IF;
END;
$migration_history_guard$;

DO $preflight$
DECLARE
  runtime_role record;
BEGIN
  SELECT rolcanlogin, rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls
    INTO runtime_role
  FROM pg_catalog.pg_roles
  WHERE rolname = 'smh_api_runtime';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Required role smh_api_runtime does not exist; provision its login/secret separately';
  END IF;

  IF NOT runtime_role.rolcanlogin OR runtime_role.rolsuper
     OR runtime_role.rolcreaterole OR runtime_role.rolcreatedb
     OR runtime_role.rolreplication OR runtime_role.rolbypassrls THEN
    RAISE EXCEPTION 'smh_api_runtime has unsafe role attributes';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_auth_members m
    JOIN pg_catalog.pg_roles member_role ON member_role.oid = m.member
    WHERE member_role.rolname = 'smh_api_runtime'
  ) THEN
    RAISE EXCEPTION 'smh_api_runtime has inherited role memberships; review before provisioning';
  END IF;
END;
$preflight$;

GRANT USAGE ON SCHEMA public TO smh_api_runtime;
REVOKE CREATE ON SCHEMA public FROM smh_api_runtime;

DO $database_acl_reconcile$
BEGIN
  EXECUTE format('REVOKE CREATE ON DATABASE %I FROM smh_api_runtime', current_database());
END;
$database_acl_reconcile$;

-- Clear table-level privileges on every existing public table, not just
-- currently-known operational tables. This also handles future table names.
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM smh_api_runtime;

-- PostgreSQL column ACLs are independent of table ACLs. Clear every column
-- privilege on every public base/partitioned table, including role_requests.
DO $column_acl_reconcile$
DECLARE
  target record;
  column_list text;
BEGIN
  FOR target IN
    SELECT c.relname AS table_name
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
    ORDER BY c.relname
  LOOP
    SELECT string_agg(format('%I', a.attname), ', ' ORDER BY a.attnum)
      INTO column_list
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = target.table_name
      AND a.attnum > 0
      AND NOT a.attisdropped;

    IF column_list IS NOT NULL THEN
      EXECUTE format(
        'REVOKE ALL (%s) ON TABLE public.%I FROM smh_api_runtime',
        column_list,
        target.table_name
      );
    END IF;
  END LOOP;
END;
$column_acl_reconcile$;

-- Exact profile-only API contract.
GRANT SELECT (user_id, display_name, phone)
  ON TABLE public.profiles TO smh_api_runtime;
GRANT INSERT (user_id, display_name)
  ON TABLE public.profiles TO smh_api_runtime;
GRANT UPDATE (display_name, phone, updated_at)
  ON TABLE public.profiles TO smh_api_runtime;
GRANT SELECT (user_id, role)
  ON TABLE public.user_roles TO smh_api_runtime;

-- No role-request endpoint exists in the audited Function source.
-- The all-table/all-column reconciliation above intentionally leaves this denied.

REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM smh_api_runtime;

-- Migration 0004 removes PUBLIC EXECUTE; grant the one required caller.
GRANT EXECUTE ON FUNCTION public.ensure_customer_role(uuid) TO smh_api_runtime;

-- Fail closed unless the resulting effective table/column/sequence/schema ACLs
-- match the profile-only allowlist. These checks execute before COMMIT.
DO $postconditions$
DECLARE
  target record;
  column_target record;
  allowed_select boolean;
  allowed_insert boolean;
  allowed_update boolean;
BEGIN
  IF NOT has_schema_privilege('smh_api_runtime', 'public', 'USAGE') THEN
    RAISE EXCEPTION 'Runtime role is missing public schema USAGE';
  END IF;
  IF has_schema_privilege('smh_api_runtime', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'Runtime role unexpectedly has public schema CREATE';
  END IF;
  IF has_database_privilege('smh_api_runtime', current_database(), 'CREATE') THEN
    RAISE EXCEPTION 'Runtime role unexpectedly has database CREATE';
  END IF;
  IF NOT has_function_privilege(
    'smh_api_runtime', 'public.ensure_customer_role(uuid)', 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Runtime role is missing ensure_customer_role EXECUTE';
  END IF;

  -- No table-level privilege is permitted; all API table access is column-scoped.
  FOR target IN
    SELECT c.relname AS table_name
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
  LOOP
    IF has_table_privilege('smh_api_runtime', format('public.%I', target.table_name), 'SELECT')
       OR has_table_privilege('smh_api_runtime', format('public.%I', target.table_name), 'INSERT')
       OR has_table_privilege('smh_api_runtime', format('public.%I', target.table_name), 'UPDATE')
       OR has_table_privilege('smh_api_runtime', format('public.%I', target.table_name), 'DELETE')
       OR has_table_privilege('smh_api_runtime', format('public.%I', target.table_name), 'TRUNCATE')
       OR has_table_privilege('smh_api_runtime', format('public.%I', target.table_name), 'REFERENCES')
       OR has_table_privilege('smh_api_runtime', format('public.%I', target.table_name), 'TRIGGER') THEN
      RAISE EXCEPTION 'Runtime role has unexpected table-level privileges on public.%', target.table_name;
    END IF;
  END LOOP;

  FOR column_target IN
    SELECT c.relname AS table_name, a.attname AS column_name
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND a.attnum > 0
      AND NOT a.attisdropped
  LOOP
    allowed_select :=
      (column_target.table_name = 'profiles' AND column_target.column_name IN ('user_id', 'display_name', 'phone'))
      OR (column_target.table_name = 'user_roles' AND column_target.column_name IN ('user_id', 'role'));
    allowed_insert :=
      column_target.table_name = 'profiles' AND column_target.column_name IN ('user_id', 'display_name');
    allowed_update :=
      column_target.table_name = 'profiles' AND column_target.column_name IN ('display_name', 'phone', 'updated_at');

    IF has_column_privilege('smh_api_runtime', format('public.%I', column_target.table_name), column_target.column_name, 'SELECT') IS DISTINCT FROM allowed_select
       OR has_column_privilege('smh_api_runtime', format('public.%I', column_target.table_name), column_target.column_name, 'INSERT') IS DISTINCT FROM allowed_insert
       OR has_column_privilege('smh_api_runtime', format('public.%I', column_target.table_name), column_target.column_name, 'UPDATE') IS DISTINCT FROM allowed_update
       OR has_column_privilege('smh_api_runtime', format('public.%I', column_target.table_name), column_target.column_name, 'REFERENCES') THEN
      RAISE EXCEPTION 'Runtime column ACL mismatch on public.%.%', column_target.table_name, column_target.column_name;
    END IF;
  END LOOP;

  FOR target IN
    SELECT c.relname AS sequence_name
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'S'
  LOOP
    IF has_sequence_privilege('smh_api_runtime', format('public.%I', target.sequence_name), 'USAGE')
       OR has_sequence_privilege('smh_api_runtime', format('public.%I', target.sequence_name), 'SELECT')
       OR has_sequence_privilege('smh_api_runtime', format('public.%I', target.sequence_name), 'UPDATE') THEN
      RAISE EXCEPTION 'Runtime role has unexpected sequence privileges on public.%', target.sequence_name;
    END IF;
  END LOOP;
END;
$postconditions$;

COMMIT;
