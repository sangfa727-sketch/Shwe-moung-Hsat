-- Slice 6 admin + settlement API.
-- Generic marketplace categories can be hidden until launch (is_visible);
-- existing rows stay visible. Tables otherwise exist (0001).
ALTER TABLE public.shop_categories
  ADD COLUMN IF NOT EXISTS is_visible boolean NOT NULL DEFAULT true;

GRANT SELECT (owner_user_id, suspend_reason, rejection_reason, applied_at, reviewed_at)
  ON TABLE public.shops TO smh_api_runtime;
GRANT UPDATE (is_suspended, suspend_reason, approval_status, rejection_reason, reviewed_at, updated_at)
  ON TABLE public.shops TO smh_api_runtime;

GRANT INSERT, DELETE ON TABLE public.wards TO smh_api_runtime;
GRANT UPDATE (name, delivery_fee_mmk, delivery_minutes, sort_order, is_active)
  ON TABLE public.wards TO smh_api_runtime;

GRANT SELECT (icon, color, photo_url, sort_order, is_active, is_visible)
  ON TABLE public.shop_categories TO smh_api_runtime;
GRANT INSERT, DELETE ON TABLE public.shop_categories TO smh_api_runtime;
GRANT UPDATE (name, icon, color, photo_url, sort_order, is_active, is_visible)
  ON TABLE public.shop_categories TO smh_api_runtime;

GRANT SELECT (commission_percent) ON TABLE public.app_settings TO smh_api_runtime;
GRANT SELECT (shop_name_snapshot, rider_name_snapshot, delivered_at)
  ON TABLE public.orders TO smh_api_runtime;
GRANT SELECT, INSERT, DELETE ON TABLE public.settlement_marks TO smh_api_runtime;

INSERT INTO public.schema_migrations(version, name) VALUES (11, 'admin_settlement') ON CONFLICT (version) DO NOTHING;
