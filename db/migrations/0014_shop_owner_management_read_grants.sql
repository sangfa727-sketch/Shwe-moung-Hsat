-- Shop Owner read API: extend only the column-level reads required to
-- return the owner's own shop profile and application/review state.
-- No data writes or broad table-level grants are introduced.
GRANT SELECT (owner_user_id, created_at, suspend_reason, rejection_reason,
              applied_at, reviewed_at)
  ON TABLE public.shops TO smh_api_runtime;

INSERT INTO public.schema_migrations(version, name)
VALUES (14, 'shop_owner_management_read_grants')
ON CONFLICT (version) DO NOTHING;
