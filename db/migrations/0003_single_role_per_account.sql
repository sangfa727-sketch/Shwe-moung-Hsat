-- Enforce exactly one application role per authenticated account.
-- Safe for the current Development database: preflight must reject existing duplicates.
-- Apply this migration transactionally on the target branch.

LOCK TABLE public.user_roles IN ACCESS EXCLUSIVE MODE;

DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.user_roles
    GROUP BY user_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot enforce single-role accounts: duplicate user_roles rows exist';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.schema_migrations
    WHERE version = 3
      AND name <> 'single_role_per_account'
  ) THEN
    RAISE EXCEPTION 'Migration version 3 is already recorded with a different name';
  END IF;
END;
$migration$;

ALTER TABLE public.user_roles
  ADD CONSTRAINT user_roles_one_role_per_user UNIQUE (user_id);

CREATE OR REPLACE FUNCTION public.ensure_customer_role(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'user_id is required' USING ERRCODE = '22004';
  END IF;

  -- Existing Shop Owner, Rider, or Admin roles are preserved.
  -- The unique user_id constraint makes concurrent role bootstrap safe.
  INSERT INTO public.user_roles(user_id, role)
  VALUES (p_user_id, 'customer')
  ON CONFLICT (user_id) DO NOTHING;
END;
$function$;

INSERT INTO public.schema_migrations(version, name)
VALUES (3, 'single_role_per_account')
ON CONFLICT (version) DO NOTHING;
