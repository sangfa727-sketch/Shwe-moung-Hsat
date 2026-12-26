-- Slice 4 order core API: grant the restricted runtime role exactly the
-- columns the order API reads/writes. Tables exist (0001). Every query is
-- additionally scoped by verified JWT user_id / shop ownership and status
-- guards in the API; no rider/admin columns are granted here.
GRANT SELECT (owner_user_id) ON TABLE public.shops TO smh_api_runtime;
GRANT SELECT (accept_timeout_minutes) ON TABLE public.app_settings TO smh_api_runtime;

GRANT SELECT (id, code, idempotency_key, customer_user_id, shop_id,
  shop_name_snapshot, customer_name, customer_phone, ward_id,
  ward_name_snapshot, delivery_address, landmark, customer_note,
  payment_method, subtotal_mmk, delivery_fee_mmk, total_mmk, eta_minutes,
  placed_at, eta_deadline, accept_deadline, status, end_reason,
  prep_extra_minutes, ready_at, created_at, updated_at)
  ON TABLE public.orders TO smh_api_runtime;
GRANT INSERT (code, idempotency_key, customer_user_id, shop_id,
  shop_name_snapshot, customer_name, customer_phone, ward_id,
  ward_name_snapshot, delivery_address, landmark, customer_note,
  payment_method, subtotal_mmk, delivery_fee_mmk, total_mmk, eta_minutes,
  eta_deadline, accept_deadline, status)
  ON TABLE public.orders TO smh_api_runtime;
GRANT UPDATE (status, end_reason, prep_extra_minutes, eta_minutes,
  eta_deadline, ready_at, updated_at)
  ON TABLE public.orders TO smh_api_runtime;

GRANT SELECT (id, order_id, shop_id, menu_item_id, item_name_snapshot,
  option_snapshot, unit_price_mmk, quantity, line_note, line_total_mmk)
  ON TABLE public.order_items TO smh_api_runtime;
GRANT INSERT (order_id, shop_id, menu_item_id, item_name_snapshot,
  option_snapshot, unit_price_mmk, quantity, line_note)
  ON TABLE public.order_items TO smh_api_runtime;

GRANT INSERT (order_id, status, actor_user_id, reason)
  ON TABLE public.order_status_events TO smh_api_runtime;
GRANT USAGE, SELECT ON SEQUENCE public.order_status_events_id_seq TO smh_api_runtime;

INSERT INTO public.schema_migrations(version, name) VALUES (9, 'order_core_grants') ON CONFLICT (version) DO NOTHING;
