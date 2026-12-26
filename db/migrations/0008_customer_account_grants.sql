-- Slice 3 customer account API: saved addresses + favourite shops.
-- Tables already exist (0001); grant the restricted runtime role exactly
-- the columns the API reads/writes. Every API query is additionally scoped
-- by the verified JWT user_id; no cross-customer access is possible
-- through the API surface.
GRANT SELECT (id, user_id, label, ward_id, address, landmark, is_default, created_at, updated_at)
  ON TABLE public.customer_addresses TO smh_api_runtime;
GRANT INSERT (user_id, label, ward_id, address, landmark, is_default)
  ON TABLE public.customer_addresses TO smh_api_runtime;
GRANT UPDATE (label, ward_id, address, landmark, is_default, updated_at)
  ON TABLE public.customer_addresses TO smh_api_runtime;
GRANT DELETE ON TABLE public.customer_addresses TO smh_api_runtime;

GRANT SELECT (user_id, shop_id, created_at)
  ON TABLE public.customer_favourite_shops TO smh_api_runtime;
GRANT INSERT (user_id, shop_id)
  ON TABLE public.customer_favourite_shops TO smh_api_runtime;
GRANT DELETE ON TABLE public.customer_favourite_shops TO smh_api_runtime;

INSERT INTO public.schema_migrations(version, name) VALUES (8, 'customer_account_grants') ON CONFLICT (version) DO NOTHING;
