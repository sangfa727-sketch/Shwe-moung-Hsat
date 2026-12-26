-- Signed, single-use Customer role bootstrap and least-privilege runtime ACLs.
-- This migration is branch-scoped. Preflight must confirm the expected v1-v5
-- migration history and inspect all existing grants before applying.

DO $preflight$
BEGIN
  IF to_regclass('public.profiles') IS NULL
     OR to_regclass('public.user_roles') IS NULL
     OR to_regclass('public.role_requests') IS NULL
     OR to_regprocedure('public.ensure_customer_role(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Customer bootstrap prerequisites are missing';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.schema_migrations
    WHERE version = 6 AND name IS DISTINCT FROM 'signed_customer_bootstrap'
  ) THEN
    RAISE EXCEPTION 'Migration version 6 is already recorded with a different name';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_namespace
    WHERE nspname = 'private'
  ) THEN
    RAISE EXCEPTION 'Schema private already exists; inspect and reconcile it before migration';
  END IF;
END;
$preflight$;

DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smh_customer_bootstrap_owner') THEN
    EXECUTE 'CREATE ROLE smh_customer_bootstrap_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT';
  ELSE
    IF EXISTS (
      SELECT 1 FROM pg_roles
      WHERE rolname = 'smh_customer_bootstrap_owner'
        AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole
          OR rolreplication OR rolbypassrls OR rolinherit)
    ) THEN
      RAISE EXCEPTION 'Bootstrap function owner role has unsafe attributes';
    END IF;
  END IF;
END;
$role$;

GRANT smh_customer_bootstrap_owner TO shwe_mong_hsat_app;

DO $membership$
BEGIN
  IF pg_has_role('smh_api_runtime', 'smh_customer_bootstrap_owner', 'MEMBER') THEN
    RAISE EXCEPTION 'Runtime role must not be a member of the bootstrap owner role';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_auth_members m
    WHERE m.member = (SELECT oid FROM pg_roles WHERE rolname = 'smh_customer_bootstrap_owner')
  ) THEN
    RAISE EXCEPTION 'Bootstrap owner role must not inherit any other role';
  END IF;
END;
$membership$;

CREATE SCHEMA private AUTHORIZATION shwe_mong_hsat_app;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO smh_api_runtime, smh_customer_bootstrap_owner;
GRANT CREATE ON SCHEMA private TO smh_customer_bootstrap_owner;

CREATE TABLE private.customer_bootstrap_secrets (
  key_id text PRIMARY KEY CHECK (key_id ~ '^[A-Za-z0-9_-]{1,32}$'),
  secret bytea NOT NULL CHECK (octet_length(secret) >= 32),
  expected_issuer text NOT NULL CHECK (length(expected_issuer) BETWEEN 1 AND 512),
  expected_audience text NOT NULL CHECK (length(expected_audience) BETWEEN 1 AND 512),
  enabled boolean NOT NULL DEFAULT true,
  not_before timestamptz NOT NULL,
  not_after timestamptz NOT NULL,
  CHECK (not_after > not_before)
);

CREATE TABLE private.customer_bootstrap_replays (
  jti uuid PRIMARY KEY,
  subject uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE private.customer_bootstrap_secrets FROM PUBLIC, smh_api_runtime;
REVOKE ALL ON TABLE private.customer_bootstrap_replays FROM PUBLIC, smh_api_runtime;
GRANT SELECT ON TABLE private.customer_bootstrap_secrets TO smh_customer_bootstrap_owner;
GRANT INSERT (jti, subject, expires_at) ON TABLE private.customer_bootstrap_replays TO smh_customer_bootstrap_owner;
GRANT SELECT (jti) ON TABLE private.customer_bootstrap_replays TO smh_customer_bootstrap_owner;

GRANT SELECT (user_id) ON TABLE public.profiles TO smh_customer_bootstrap_owner;
GRANT SELECT (user_id, role) ON TABLE public.user_roles TO smh_customer_bootstrap_owner;
GRANT INSERT (user_id, role) ON TABLE public.user_roles TO smh_customer_bootstrap_owner;

-- Reconcile the Runtime allowlist. Revoke table and prior column SELECT grants,
-- then grant only the exact columns queried by the API.
REVOKE SELECT ON TABLE public.profiles FROM smh_api_runtime;
REVOKE SELECT (user_id, display_name, phone, created_at, updated_at)
  ON TABLE public.profiles FROM smh_api_runtime;
GRANT SELECT (user_id, display_name, phone) ON TABLE public.profiles TO smh_api_runtime;
REVOKE INSERT (phone) ON TABLE public.profiles FROM smh_api_runtime;

REVOKE SELECT ON TABLE public.user_roles FROM smh_api_runtime;
REVOKE SELECT (user_id, role, granted_at, granted_by)
  ON TABLE public.user_roles FROM smh_api_runtime;
GRANT SELECT (user_id, role) ON TABLE public.user_roles TO smh_api_runtime;

REVOKE ALL PRIVILEGES ON TABLE public.role_requests FROM smh_api_runtime;
DO $role_request_acl$
DECLARE
  v_columns text;
BEGIN
  SELECT string_agg(format('%I', a.attname), ', ')
    INTO v_columns
    FROM pg_attribute a
    WHERE a.attrelid = 'public.role_requests'::regclass
      AND a.attnum > 0
      AND NOT a.attisdropped;
  IF v_columns IS NOT NULL THEN
    EXECUTE format(
      'REVOKE ALL (%s) ON TABLE public.role_requests FROM smh_api_runtime',
      v_columns
    );
  END IF;
END;
$role_request_acl$;

-- Verify effective privileges, including grants inherited through PUBLIC or
-- memberships. Any residual access aborts this migration transaction.
DO $role_request_acl_postcondition$
DECLARE
  target_column record;
BEGIN
  IF has_table_privilege('smh_api_runtime', 'public.role_requests', 'SELECT')
     OR has_table_privilege('smh_api_runtime', 'public.role_requests', 'INSERT')
     OR has_table_privilege('smh_api_runtime', 'public.role_requests', 'UPDATE')
     OR has_table_privilege('smh_api_runtime', 'public.role_requests', 'DELETE')
     OR has_table_privilege('smh_api_runtime', 'public.role_requests', 'TRUNCATE')
     OR has_table_privilege('smh_api_runtime', 'public.role_requests', 'REFERENCES')
     OR has_table_privilege('smh_api_runtime', 'public.role_requests', 'TRIGGER') THEN
    RAISE EXCEPTION 'Runtime role retains table-level privileges on public.role_requests';
  END IF;

  FOR target_column IN
    SELECT a.attname AS column_name
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = 'public.role_requests'::regclass
      AND a.attnum > 0
      AND NOT a.attisdropped
  LOOP
    IF has_column_privilege('smh_api_runtime', 'public.role_requests', target_column.column_name, 'SELECT')
       OR has_column_privilege('smh_api_runtime', 'public.role_requests', target_column.column_name, 'INSERT')
       OR has_column_privilege('smh_api_runtime', 'public.role_requests', target_column.column_name, 'UPDATE')
       OR has_column_privilege('smh_api_runtime', 'public.role_requests', target_column.column_name, 'REFERENCES') THEN
      RAISE EXCEPTION 'Runtime role retains column privileges on public.role_requests.%', target_column.column_name;
    END IF;
  END LOOP;
END;
$role_request_acl_postcondition$;

REVOKE EXECUTE ON FUNCTION public.ensure_customer_role(uuid) FROM PUBLIC, smh_api_runtime;

SET ROLE smh_customer_bootstrap_owner;

CREATE FUNCTION private.bootstrap_customer_from_signed_token(p_token text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_parts text[];
  v_payload_bytes bytea;
  v_signature bytea;
  v_secret bytea;
  v_payload text;
  v_fields text[];
  v_subject uuid;
  v_jti uuid;
  v_iat numeric;
  v_exp numeric;
  v_now numeric;
  v_existing_role text;
  v_rows integer;
  v_key_id text;
  v_canonical text;
BEGIN
  IF session_user <> 'smh_api_runtime' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'not authorized';
  END IF;

  IF p_token IS NULL OR octet_length(p_token) = 0 OR octet_length(p_token) > 4096 THEN
    RETURN 'invalid_or_replayed';
  END IF;

  v_parts := string_to_array(p_token, '.');
  IF cardinality(v_parts) <> 4 OR v_parts[1] <> 'v1'
     OR v_parts[2] !~ '^[A-Za-z0-9_-]{1,32}$'
     OR v_parts[3] !~ '^[A-Za-z0-9_-]+$'
     OR v_parts[4] !~ '^[A-Za-z0-9_-]+$'
     OR length(v_parts[3]) % 4 = 1
     OR length(v_parts[4]) % 4 = 1 THEN
    RETURN 'invalid_or_replayed';
  END IF;

  v_key_id := v_parts[2];
  v_payload_bytes := decode(
    translate(v_parts[3], '-_', '+/') ||
    repeat('=', (4 - length(v_parts[3]) % 4) % 4),
    'base64'
  );
  v_signature := decode(
    translate(v_parts[4], '-_', '+/') ||
    repeat('=', (4 - length(v_parts[4]) % 4) % 4),
    'base64'
  );

  IF octet_length(v_signature) <> 32
     OR position(decode('00','hex') IN v_payload_bytes) > 0
     OR rtrim(translate(replace(encode(v_payload_bytes,'base64'), E'\n',''), '+/', '-_'), '=') <> v_parts[3]
     OR rtrim(translate(replace(encode(v_signature,'base64'), E'\n',''), '+/', '-_'), '=') <> v_parts[4] THEN
    RETURN 'invalid_or_replayed';
  END IF;

  BEGIN
    v_payload := convert_from(v_payload_bytes, 'UTF8');
  EXCEPTION WHEN others THEN
    RETURN 'invalid_or_replayed';
  END;

  IF position(chr(13) IN v_payload) > 0 THEN
    RETURN 'invalid_or_replayed';
  END IF;

  v_fields := string_to_array(v_payload, E'\n');
  IF cardinality(v_fields) <> 9
     OR v_fields[1] <> 'SMH-ROLE-BOOTSTRAP-V1'
     OR v_fields[2] <> v_key_id
     OR v_fields[3] <> 'customer_bootstrap'
     OR v_fields[4] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     OR v_fields[9] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     OR v_fields[7] !~ '^(0|[1-9][0-9]{0,15})$'
     OR v_fields[8] !~ '^(0|[1-9][0-9]{0,15})$'
     OR length(v_fields[5]) NOT BETWEEN 1 AND 512
     OR length(v_fields[6]) NOT BETWEEN 1 AND 512
     OR position(chr(10) IN v_fields[5]) > 0
     OR position(chr(10) IN v_fields[6]) > 0 THEN
    RETURN 'invalid_or_replayed';
  END IF;

  v_canonical := array_to_string(v_fields, E'\n');
  IF v_canonical <> v_payload THEN
    RETURN 'invalid_or_replayed';
  END IF;

  v_subject := v_fields[4]::uuid;
  v_jti := v_fields[9]::uuid;
  IF v_subject::text <> v_fields[4] OR v_jti::text <> v_fields[9] THEN
    RETURN 'invalid_or_replayed';
  END IF;

  v_iat := v_fields[7]::numeric;
  v_exp := v_fields[8]::numeric;
  IF v_iat > 9007199254740991 OR v_exp > 9007199254740991 THEN
    RETURN 'invalid_or_replayed';
  END IF;

  SELECT s.secret
    INTO v_secret
    FROM private.customer_bootstrap_secrets AS s
   WHERE s.key_id = v_key_id
     AND s.enabled
     AND statement_timestamp() >= s.not_before
     AND statement_timestamp() < s.not_after
     AND s.expected_issuer = v_fields[5]
     AND s.expected_audience = v_fields[6];

  IF v_secret IS NULL THEN
    RETURN 'invalid_or_replayed';
  END IF;

  IF public.hmac(convert_to('v1.' || v_key_id || '.' || v_parts[3], 'UTF8'), v_secret, 'sha256') <> v_signature THEN
    RETURN 'invalid_or_replayed';
  END IF;

  v_now := extract(epoch FROM clock_timestamp());
  IF v_iat > v_now + 5
     OR v_exp <= v_now
     OR v_exp <= v_iat
     OR v_exp - v_iat > 30 THEN
    RETURN 'invalid_or_replayed';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles AS p WHERE p.user_id = v_subject
  ) THEN
    RETURN 'invalid_or_replayed';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('smh:user-role:v1:' || v_subject::text, 0)
  );

  INSERT INTO private.customer_bootstrap_replays (jti, subject, expires_at)
  VALUES (v_jti, v_subject, to_timestamp(v_exp::double precision))
  ON CONFLICT (jti) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RETURN 'invalid_or_replayed';
  END IF;

  SELECT ur.role
    INTO v_existing_role
    FROM public.user_roles AS ur
   WHERE ur.user_id = v_subject;

  IF FOUND THEN
    IF v_existing_role = 'customer' THEN
      RETURN 'already_customer';
    END IF;
    RETURN 'role_conflict';
  END IF;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (v_subject, 'customer')
  ON CONFLICT (user_id) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;

  IF v_rows = 1 THEN
    RETURN 'created';
  END IF;

  SELECT ur.role
    INTO v_existing_role
    FROM public.user_roles AS ur
   WHERE ur.user_id = v_subject;

  IF FOUND AND v_existing_role = 'customer' THEN
    RETURN 'already_customer';
  END IF;
  RETURN 'role_conflict';
END;
$function$;

REVOKE ALL ON FUNCTION private.bootstrap_customer_from_signed_token(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.bootstrap_customer_from_signed_token(text) TO smh_api_runtime;

RESET ROLE;
REVOKE CREATE ON SCHEMA private FROM smh_customer_bootstrap_owner;

INSERT INTO public.schema_migrations(version, name)
VALUES (6, 'signed_customer_bootstrap')
ON CONFLICT (version) DO NOTHING;
