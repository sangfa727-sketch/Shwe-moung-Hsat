-- Slice 5 rider API: grant the restricted runtime role exactly the
-- columns the rider/admin-assign API reads/writes. Tables exist (0001).
-- Every query is additionally scoped by verified JWT user_id / role /
-- rider ownership and status guards in the API; no settlement columns.
GRANT SELECT (id, user_id, name, phone, vehicle_note, is_active, is_online)
  ON TABLE public.riders TO smh_api_runtime;
GRANT UPDATE (is_online, updated_at)
  ON TABLE public.riders TO smh_api_runtime;

GRANT SELECT (rider_id, rider_name_snapshot, rider_phone_snapshot,
  assigned_at, picked_up_at, delivered_at, cod_collected_mmk, cod_note,
  delivery_fail_reason, failed_at)
  ON TABLE public.orders TO smh_api_runtime;
GRANT UPDATE (rider_id, rider_name_snapshot, rider_phone_snapshot,
  assigned_at, picked_up_at, delivered_at, cod_collected_mmk, cod_note,
  delivery_fail_reason, failed_at)
  ON TABLE public.orders TO smh_api_runtime;

GRANT SELECT (phone, address, landmark)
  ON TABLE public.shops TO smh_api_runtime;

INSERT INTO public.schema_migrations(version, name) VALUES (10, 'rider_api_grants') ON CONFLICT (version) DO NOTHING;
