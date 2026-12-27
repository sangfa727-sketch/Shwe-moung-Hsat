-- App Owner authority and owner-only Admin appointment (Development-first).
-- Owner is NOT an application role: the account keeps exactly one role ('admin').
-- The exact email is the bootstrap identity; this migration is safe when the
-- identity is absent on another branch (that branch requires separate provisioning).

DO $preflight$
BEGIN
  IF to_regclass('public.profiles') IS NULL
     OR to_regclass('public.user_roles') IS NULL
     OR to_regclass('public.schema_migrations') IS NULL
     OR to_regclass('neon_auth."user"') IS NULL THEN
    RAISE EXCEPTION 'App Owner migration prerequisites are missing';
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

-- Restricted runtime can verify owner status, appoint/revoke ordinary admins,
-- and append/read its own authority audit records. It cannot alter owner rows.
GRANT USAGE ON SCHEMA neon_auth TO smh_api_runtime;
GRANT SELECT (id, name, email) ON TABLE neon_auth."user" TO smh_api_runtime;
GRANT INSERT (user_id, display_name) ON TABLE public.profiles TO smh_api_runtime;
GRANT SELECT (user_id, role, granted_at) ON TABLE public.user_roles TO smh_api_runtime;
GRANT INSERT (user_id, role, granted_by) ON TABLE public.user_roles TO smh_api_runtime;
GRANT DELETE ON TABLE public.user_roles TO smh_api_runtime;
GRANT INSERT (user_id, role, granted_by) ON TABLE public.user_roles TO smh_api_runtime;
GRANT DELETE ON TABLE public.user_roles TO smh_api_runtime;
GRANT SELECT (user_id, granted_at, authority_key) ON TABLE public.app_owner_authorities TO smh_api_runtime;
GRANT SELECT (id, actor_user_id, target_user_id, action, occurred_at, details)
  ON TABLE public.admin_authority_audit TO smh_api_runtime;
GRANT INSERT (actor_user_id, target_user_id, action, details)
  ON TABLE public.admin_authority_audit TO smh_api_runtime;
GRANT USAGE, SELECT ON SEQUENCE public.admin_authority_audit_id_seq TO smh_api_runtime;

-- The application runtime must never be able to grant, revoke, or rewrite owner authority.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.app_owner_authorities FROM smh_api_runtime;

INSERT INTO public.schema_migrations(version, name)
VALUES (12, 'app_owner_authority')
ON CONFLICT (version) DO NOTHING;
