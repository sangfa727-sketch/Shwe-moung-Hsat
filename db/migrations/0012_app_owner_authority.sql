-- App Owner authority and owner-only Admin appointment (Development-first).
-- Owner is NOT an application role: the account keeps exactly one role ('admin').
-- The exact Neon Auth identity must exist on each branch before this migration
-- is applied; preflight fails closed when it is missing.

DO $preflight$
BEGIN
  IF to_regclass('public.profiles') IS NULL
     OR to_regclass('public.user_roles') IS NULL
     OR to_regclass('public.schema_migrations') IS NULL
     OR to_regclass('neon_auth."user"') IS NULL
     OR to_regnamespace('private') IS NULL THEN
    RAISE EXCEPTION 'App Owner migration prerequisites are missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM neon_auth."user" WHERE lower(email) = lower('sangfa727@gmail.com')
  ) THEN
    RAISE EXCEPTION 'App Owner Neon Auth identity must exist on this branch before migration';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.user_roles'::regclass
      AND conname = 'user_roles_one_role_per_user'
      AND contype = 'u'
  ) THEN
    RAISE EXCEPTION 'Single-role constraint is required before App Owner provisioning';
  END IF;
  IF EXISTS (SELECT 1 FROM public.schema_migrations
             WHERE version = 12 AND name <> 'app_owner_authority') THEN
    RAISE EXCEPTION 'Migration version 12 is already recorded with a different name';
  END IF;
  IF EXISTS (
    SELECT 1 FROM neon_auth."user" u
    JOIN public.user_roles r ON r.user_id = u.id
    WHERE lower(u.email) = lower('sangfa727@gmail.com') AND r.role <> 'admin'
  ) THEN
    RAISE EXCEPTION 'App Owner identity already has a non-admin application role; resolve explicitly';
  END IF;
END;
$preflight$;

CREATE TABLE IF NOT EXISTS public.app_owner_authorities (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(user_id) ON DELETE RESTRICT,
  granted_at timestamptz NOT NULL DEFAULT now(),
  authority_key text NOT NULL DEFAULT 'primary_owner' CHECK (authority_key = 'primary_owner')
);
CREATE UNIQUE INDEX IF NOT EXISTS app_owner_singleton_idx
  ON public.app_owner_authorities(authority_key);

CREATE TABLE IF NOT EXISTS public.admin_authority_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE RESTRICT,
  target_user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('admin_appointed','admin_revoked')),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object')
);
CREATE INDEX IF NOT EXISTS admin_authority_audit_recent_idx
  ON public.admin_authority_audit(occurred_at DESC, id DESC);

-- Provision only the named identity when it exists on this branch.
INSERT INTO public.profiles(user_id, display_name)
SELECT u.id, coalesce(nullif(btrim(u.name), ''), 'App Owner')
FROM neon_auth."user" u
WHERE lower(u.email) = lower('sangfa727@gmail.com')
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.user_roles(user_id, role)
SELECT u.id, 'admin'
FROM neon_auth."user" u
WHERE lower(u.email) = lower('sangfa727@gmail.com')
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.app_owner_authorities(user_id)
SELECT u.id FROM neon_auth."user" u
WHERE lower(u.email) = lower('sangfa727@gmail.com')
ON CONFLICT (user_id) DO NOTHING;

-- Dedicated NOLOGIN definer owns only the privileges needed for admin
-- authority mutations. The API runtime receives EXECUTE, not direct writes.
DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smh_admin_authority_owner') THEN
    EXECUTE 'CREATE ROLE smh_admin_authority_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT';
  ELSE
    IF EXISTS (
      SELECT 1 FROM pg_roles
      WHERE rolname = 'smh_admin_authority_owner'
        AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole
          OR rolreplication OR rolbypassrls OR rolinherit)
    ) THEN
      RAISE EXCEPTION 'Admin authority owner role has unsafe attributes';
    END IF;
  END IF;
END;
$role$;
GRANT smh_admin_authority_owner TO shwe_mong_hsat_app;

DO $membership$
BEGIN
  IF pg_has_role('smh_api_runtime', 'smh_admin_authority_owner', 'MEMBER') THEN
    RAISE EXCEPTION 'Runtime role must not be a member of the admin authority owner role';
  END IF;
END;
$membership$;

GRANT USAGE ON SCHEMA neon_auth TO smh_api_runtime, smh_admin_authority_owner;
GRANT SELECT (id, name, email) ON TABLE neon_auth."user" TO smh_api_runtime, smh_admin_authority_owner;
GRANT SELECT (user_id, role, granted_at) ON TABLE public.user_roles TO smh_api_runtime;
-- PostgreSQL requires UPDATE privilege on at least one column for SELECT ... FOR SHARE.
-- This grants only the non-authoritative grant timestamp; the API never updates it.
GRANT UPDATE (granted_at) ON TABLE public.user_roles TO smh_api_runtime;
GRANT SELECT (user_id, role) ON TABLE public.user_roles TO smh_admin_authority_owner;
GRANT SELECT (user_id, display_name) ON TABLE public.profiles TO smh_api_runtime;
GRANT SELECT (user_id, granted_at, authority_key)
  ON TABLE public.app_owner_authorities TO smh_api_runtime, smh_admin_authority_owner;
GRANT SELECT (id, actor_user_id, target_user_id, action, occurred_at, details)
  ON TABLE public.admin_authority_audit TO smh_api_runtime;

GRANT USAGE ON SCHEMA private TO smh_admin_authority_owner;
GRANT CREATE ON SCHEMA private TO smh_admin_authority_owner;
GRANT INSERT (user_id, display_name) ON TABLE public.profiles TO smh_admin_authority_owner;
GRANT INSERT (user_id, role, granted_by), DELETE ON TABLE public.user_roles TO smh_admin_authority_owner;
GRANT INSERT (actor_user_id, target_user_id, action, details)
  ON TABLE public.admin_authority_audit TO smh_admin_authority_owner;
GRANT USAGE, SELECT ON SEQUENCE public.admin_authority_audit_id_seq TO smh_admin_authority_owner;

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
  IF session_user <> 'smh_api_runtime' THEN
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
  IF session_user <> 'smh_api_runtime' THEN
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

REVOKE ALL ON FUNCTION private.appoint_admin(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.revoke_admin(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.appoint_admin(uuid, text) TO smh_api_runtime;
GRANT EXECUTE ON FUNCTION private.revoke_admin(uuid, uuid) TO smh_api_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA private FROM smh_admin_authority_owner;

-- Explicitly deny direct owner/audit mutation to the runtime role.
REVOKE ALL PRIVILEGES ON TABLE public.app_owner_authorities FROM PUBLIC, smh_api_runtime;
GRANT SELECT (user_id, granted_at, authority_key) ON TABLE public.app_owner_authorities TO smh_api_runtime;
REVOKE ALL PRIVILEGES ON TABLE public.admin_authority_audit FROM PUBLIC, smh_api_runtime;
GRANT SELECT (id, actor_user_id, target_user_id, action, occurred_at, details)
  ON TABLE public.admin_authority_audit TO smh_api_runtime;

INSERT INTO public.schema_migrations(version, name)
VALUES (12, 'app_owner_authority')
ON CONFLICT (version) DO NOTHING;
