-- One-time App Owner self-registration after verified Neon Auth email ownership.
-- Existing public signup remains Customer-only; this path is restricted in SQL.
DO $preflight$
BEGIN
  IF to_regclass('public.schema_migrations') IS NULL
     OR to_regclass('public.app_owner_authorities') IS NULL
     OR to_regclass('public.admin_authority_audit') IS NULL
     OR to_regclass('public.profiles') IS NULL
     OR to_regclass('public.user_roles') IS NULL
     OR to_regclass('neon_auth."user"') IS NULL
     OR to_regnamespace('private') IS NULL THEN
    RAISE EXCEPTION 'Primary Owner bootstrap prerequisites are missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = 12 AND name = 'app_owner_authority') THEN
    RAISE EXCEPTION 'Migration 0012 app_owner_authority must be applied first';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smh_api_runtime') THEN
    RAISE EXCEPTION 'Restricted API runtime role is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smh_admin_authority_owner') THEN
    RAISE EXCEPTION 'Dedicated authority function owner is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.user_roles'::regclass
      AND conname = 'user_roles_one_role_per_user' AND contype = 'u'
  ) THEN
    RAISE EXCEPTION 'Single-role constraint is required for Owner bootstrap';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = 'app_owner_authorities'
      AND indexname = 'app_owner_singleton_idx'
  ) THEN
    RAISE EXCEPTION 'Primary Owner singleton index is required';
  END IF;
  IF EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = 13 AND name <> 'primary_owner_self_registration') THEN
    RAISE EXCEPTION 'Migration version 13 is recorded with a different name';
  END IF;
END;
$preflight$;

ALTER TABLE public.admin_authority_audit
  DROP CONSTRAINT IF EXISTS admin_authority_audit_action_check;
ALTER TABLE public.admin_authority_audit
  ADD CONSTRAINT admin_authority_audit_action_check
  CHECK (action IN ('admin_appointed', 'admin_revoked', 'owner_bootstrapped'));

GRANT SELECT ("emailVerified") ON TABLE neon_auth."user" TO smh_admin_authority_owner;
GRANT INSERT (user_id, authority_key) ON TABLE public.app_owner_authorities TO smh_admin_authority_owner;
GRANT INSERT (phone) ON TABLE public.profiles TO smh_admin_authority_owner;
GRANT SELECT (user_id) ON TABLE public.profiles TO smh_admin_authority_owner;
GRANT CREATE ON SCHEMA private TO smh_admin_authority_owner;

SET ROLE smh_admin_authority_owner;

CREATE OR REPLACE FUNCTION private.bootstrap_primary_owner(
  p_actor uuid,
  p_display_name text,
  p_phone text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, neon_auth, private
AS $function$
DECLARE
  v_email text;
  v_verified boolean;
  v_auth_name text;
  v_existing_role text;
  v_owner_id uuid;
BEGIN
  IF session_user <> 'smh_api_runtime' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'not authorized';
  END IF;
  IF p_actor IS NULL OR p_actor IS DISTINCT FROM
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'actor does not match verified JWT';
  END IF;
  IF p_display_name IS NULL OR length(btrim(p_display_name)) = 0 OR length(p_display_name) > 120 THEN
    RETURN jsonb_build_object('status', 'invalid_profile');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('smh:primary-owner-bootstrap:v1', 0));

  SELECT user_id INTO v_owner_id
  FROM public.app_owner_authorities
  WHERE authority_key = 'primary_owner';
  IF FOUND THEN
    IF v_owner_id = p_actor THEN
      RETURN jsonb_build_object('status', 'already_owner');
    END IF;
    RETURN jsonb_build_object('status', 'owner_already_claimed');
  END IF;

  SELECT lower(email), "emailVerified", name
    INTO v_email, v_verified, v_auth_name
  FROM neon_auth."user"
  WHERE id = p_actor;
  IF NOT FOUND OR v_email IS DISTINCT FROM lower('sangfa727@gmail.com') THEN
    RETURN jsonb_build_object('status', 'wrong_identity');
  END IF;
  IF v_verified IS DISTINCT FROM TRUE THEN
    RETURN jsonb_build_object('status', 'email_not_verified');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('smh:user-role:v1:' || p_actor::text, 0));
  SELECT role INTO v_existing_role
  FROM public.user_roles WHERE user_id = p_actor;
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'role_conflict');
  END IF;

  INSERT INTO public.profiles(user_id, display_name, phone)
  VALUES (p_actor, coalesce(nullif(btrim(p_display_name), ''), nullif(btrim(v_auth_name), ''), 'App Owner'), nullif(p_phone, ''))
  ON CONFLICT (user_id) DO NOTHING;

  INSERT INTO public.user_roles(user_id, role, granted_by)
  VALUES (p_actor, 'admin', NULL);

  INSERT INTO public.app_owner_authorities(user_id, authority_key)
  VALUES (p_actor, 'primary_owner');

  INSERT INTO public.admin_authority_audit(actor_user_id, target_user_id, action, details)
  VALUES (p_actor, p_actor, 'owner_bootstrapped',
    jsonb_build_object('email', v_email, 'source', 'verified_self_registration'));

  RETURN jsonb_build_object('status', 'created');
END;
$function$;

REVOKE ALL ON FUNCTION private.bootstrap_primary_owner(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.bootstrap_primary_owner(uuid, text, text) TO smh_api_runtime;

RESET ROLE;
REVOKE CREATE ON SCHEMA private FROM smh_admin_authority_owner;

DO $postconditions$
BEGIN
  IF NOT has_function_privilege('smh_api_runtime', 'private.bootstrap_primary_owner(uuid,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Runtime cannot execute the Owner bootstrap function';
  END IF;
  IF has_table_privilege('smh_api_runtime', 'public.app_owner_authorities', 'INSERT') THEN
    RAISE EXCEPTION 'Runtime must not directly insert Owner authority';
  END IF;
  IF has_table_privilege('smh_api_runtime', 'public.user_roles', 'INSERT') THEN
    RAISE EXCEPTION 'Runtime must not directly insert application roles';
  END IF;
END;
$postconditions$;

INSERT INTO public.schema_migrations(version, name)
VALUES (13, 'primary_owner_self_registration')
ON CONFLICT (version) DO NOTHING;
