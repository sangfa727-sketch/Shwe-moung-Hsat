-- Restrict the customer-role bootstrap helper to explicitly granted callers.
-- Apply transactionally through the migration runner.
DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.schema_migrations
    WHERE version = 4 AND name <> 'restrict_customer_role_helper'
  ) THEN
    RAISE EXCEPTION 'Migration version 4 is already recorded with a different name';
  END IF;
END;
$migration$;

REVOKE EXECUTE ON FUNCTION public.ensure_customer_role(uuid) FROM PUBLIC;

INSERT INTO public.schema_migrations(version, name)
VALUES (4, 'restrict_customer_role_helper')
ON CONFLICT (version) DO NOTHING;
