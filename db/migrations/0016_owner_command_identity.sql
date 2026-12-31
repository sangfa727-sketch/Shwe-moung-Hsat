-- Split Owner privileged database commands from the general application Runtime.
-- Forward-only migration: do not edit migrations 0012 or 0013.
-- smh_owner_command is created without a password; provision its credential out-of-band
-- only after this migration is reviewed and explicitly approved for a target branch.
DO $preflight$
BEGIN
  IF to_regclass('public.schema_migrations') IS NULL
     OR to_regclass('public.app_owner_authorities') IS NULL
     OR to_regclass('public.admin_authority_audit') IS NULL
     OR to_regnamespace('private') IS NULL THEN
    RAISE EXCEPTION 'Owner command identity prerequisites are missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = 12 AND name = 'app_owner_authority')
     OR NOT EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = 13 AND name = 'primary_owner_self_registration')
     OR NOT EXISTS (SELECT 1 FROM public.schema_migrations WHERE version = 15 AND name = 'migration_status_read_function') THEN
    RAISE EXCEPTION 'Required Owner and migration-status migrations must be applied first';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smh_api_runtime') THEN
    RAISE EXCEPTION 'General API runtime role is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smh_admin_authority_owner') THEN
    RAISE EXCEPTION 'Dedicated SECURITY DEFINER owner role is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smh_customer_bootstrap_owner') THEN
    RAISE EXCEPTION 'Customer bootstrap owner role is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'shwe_mong_hsat_app') THEN
    RAISE EXCEPTION 'Migration owner role is missing';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smh_owner_command') THEN
    RAISE EXCEPTION 'smh_owner_command already exists; investigate before applying this migration';
  END IF;
END;
$preflight$;

CREATE ROLE smh_owner_command LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;

DO $membership$
BEGIN
  IF pg_has_role('smh_api_runtime', 'smh_owner_command', 'MEMBER')
     OR pg_has_role('smh_owner_command', 'smh_admin_authority_owner', 'MEMBER')
     OR pg_has_role('smh_owner_command', 'shwe_mong_hsat_app', 'MEMBER') THEN
    RAISE EXCEPTION 'Owner command identity has an unsafe role membership';
  END IF;
END;
$membership$;

GRANT USAGE ON SCHEMA private TO smh_owner_command;
GRANT SELECT (user_id, granted_at, authority_key)
  ON TABLE public.app_owner_authorities TO smh_owner_command;

-- Temporarily restore CREATE only while replacing the existing definer-owned functions.
GRANT CREATE ON SCHEMA private TO smh_admin_authority_owner;
SET ROLE smh_admin_authority_owner;

CREATE OR REPLACE FUNCTION private.appoint_admin(p_actor uuid, p_email text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, neon_auth, private
AS $function$
DECLARE
  v_target_id uuid;
  v_target_name text;
  v_target_email text;
  v_existing_role text;
  v_count integer;
  v_claim_subject uuid;
BEGIN
  IF session_user <> 'smh_owner_command' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'not authorized';
  END IF;
  v_claim_subject := (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid;
  IF p_actor IS DISTINCT FROM v_claim_subject THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'actor does not match verified JWT';
  END IF;
  IF p_actor IS NULL OR p_email IS NULL
     OR length(p_email) > 254
     OR p_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' THEN
    RETURN jsonb_build_object('status', 'invalid_email');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_owner_authorities WHERE user_id = p_actor) THEN
    RETURN jsonb_build_object('status', 'forbidden');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('smh:admin-appoint-email:v1:' || lower(p_email), 0));
  SELECT count(*)::integer INTO v_count
    FROM neon_auth."user" WHERE lower(email) = lower(p_email);
  IF v_count = 0 THEN RETURN jsonb_build_object('status', 'identity_not_found'); END IF;
  IF v_count <> 1 THEN RETURN jsonb_build_object('status', 'identity_ambiguous'); END IF;

  SELECT id, name, email INTO v_target_id, v_target_name, v_target_email
    FROM neon_auth."user" WHERE lower(email) = lower(p_email);
  IF v_target_id = p_actor THEN RETURN jsonb_build_object('status', 'owner_already_admin'); END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('smh:user-role:v1:' || v_target_id::text, 0));
  SELECT role INTO v_existing_role FROM public.user_roles WHERE user_id = v_target_id;
  IF FOUND THEN
    IF v_existing_role = 'admin' THEN RETURN jsonb_build_object('status', 'already_admin'); END IF;
    RETURN jsonb_build_object('status', 'role_conflict');
  END IF;

  INSERT INTO public.profiles(user_id, display_name)
  VALUES (v_target_id, coalesce(nullif(btrim(v_target_name), ''), lower(p_email)))
  ON CONFLICT (user_id) DO NOTHING;
  INSERT INTO public.user_roles(user_id, role, granted_by)
  VALUES (v_target_id, 'admin', p_actor);
  INSERT INTO public.admin_authority_audit(actor_user_id, target_user_id, action, details)
  VALUES (p_actor, v_target_id, 'admin_appointed', jsonb_build_object('email', lower(p_email)));

  RETURN jsonb_build_object(
    'status', 'created', 'id', v_target_id, 'name', coalesce(v_target_name, ''),
    'email', v_target_email, 'isOwner', false
  );
END;
$function$;

CREATE OR REPLACE FUNCTION private.revoke_admin(p_actor uuid, p_target uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $function$
DECLARE
  v_removed uuid;
  v_claim_subject uuid;
BEGIN
  IF session_user <> 'smh_owner_command' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'not authorized';
  END IF;
  v_claim_subject := (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid;
  IF p_actor IS DISTINCT FROM v_claim_subject THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'actor does not match verified JWT';
  END IF;
  IF p_actor IS NULL OR p_target IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.app_owner_authorities WHERE user_id = p_actor) THEN
    RETURN 'forbidden';
  END IF;
  IF p_actor = p_target THEN RETURN 'self_revoke'; END IF;
  IF EXISTS (SELECT 1 FROM public.app_owner_authorities WHERE user_id = p_target) THEN
    RETURN 'owner_protected';
  END IF;

  DELETE FROM public.user_roles
   WHERE user_id = p_target AND role = 'admin'
   RETURNING user_id INTO v_removed;
  IF v_removed IS NULL THEN RETURN 'admin_not_found'; END IF;

  INSERT INTO public.admin_authority_audit(actor_user_id, target_user_id, action)
  VALUES (p_actor, p_target, 'admin_revoked');
  RETURN 'revoked';
END;
$function$;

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
  IF session_user <> 'smh_owner_command' THEN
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

REVOKE ALL ON FUNCTION private.appoint_admin(uuid, text) FROM PUBLIC, smh_api_runtime;
REVOKE ALL ON FUNCTION private.revoke_admin(uuid, uuid) FROM PUBLIC, smh_api_runtime;
REVOKE ALL ON FUNCTION private.bootstrap_primary_owner(uuid, text, text) FROM PUBLIC, smh_api_runtime;
GRANT EXECUTE ON FUNCTION private.appoint_admin(uuid, text) TO smh_owner_command;
GRANT EXECUTE ON FUNCTION private.revoke_admin(uuid, uuid) TO smh_owner_command;
GRANT EXECUTE ON FUNCTION private.bootstrap_primary_owner(uuid, text, text) TO smh_owner_command;

RESET ROLE;
REVOKE CREATE ON SCHEMA private FROM smh_admin_authority_owner;

DO $postconditions$
BEGIN
  IF has_function_privilege('smh_api_runtime', 'private.appoint_admin(uuid,text)', 'EXECUTE')
     OR has_function_privilege('smh_api_runtime', 'private.revoke_admin(uuid,uuid)', 'EXECUTE')
     OR has_function_privilege('smh_api_runtime', 'private.bootstrap_primary_owner(uuid,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'General Runtime must not execute Owner privileged functions';
  END IF;
  IF NOT has_function_privilege('smh_owner_command', 'private.appoint_admin(uuid,text)', 'EXECUTE')
     OR NOT has_function_privilege('smh_owner_command', 'private.revoke_admin(uuid,uuid)', 'EXECUTE')
     OR NOT has_function_privilege('smh_owner_command', 'private.bootstrap_primary_owner(uuid,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Owner command identity lacks required function execution';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM (VALUES
      ('public.app_owner_authorities'), ('public.user_roles'), ('public.admin_authority_audit')
    ) AS protected(table_name)
    CROSS JOIN (VALUES
      ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')
    ) AS privilege(privilege_name)
    WHERE has_table_privilege('smh_owner_command', protected.table_name, privilege.privilege_name)
  ) THEN
    RAISE EXCEPTION 'Owner command identity must not mutate protected tables directly';
  END IF;
  IF has_schema_privilege('smh_owner_command', 'public', 'CREATE')
     OR has_schema_privilege('smh_owner_command', 'private', 'CREATE') THEN
    RAISE EXCEPTION 'Owner command identity must not create objects in application schemas';
  END IF;
  IF pg_has_role('smh_owner_command', 'smh_api_runtime', 'MEMBER')
     OR pg_has_role('smh_owner_command', 'smh_admin_authority_owner', 'MEMBER')
     OR pg_has_role('smh_owner_command', 'smh_customer_bootstrap_owner', 'MEMBER')
     OR pg_has_role('smh_owner_command', 'shwe_mong_hsat_app', 'MEMBER') THEN
    RAISE EXCEPTION 'Owner command identity must not inherit application or privileged roles';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'smh_owner_command'
      AND rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
      AND NOT rolreplication AND NOT rolbypassrls AND NOT rolinherit
  ) THEN
    RAISE EXCEPTION 'Owner command role attributes are unsafe';
  END IF;
END;
$postconditions$;

INSERT INTO public.schema_migrations(version, name)
VALUES (16, 'owner_command_identity')
ON CONFLICT (version) DO NOTHING;
