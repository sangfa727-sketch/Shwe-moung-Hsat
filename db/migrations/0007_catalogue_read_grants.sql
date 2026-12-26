-- Slice 2 customer catalogue read API: grant the restricted runtime role
-- SELECT on exactly the public catalogue columns the API queries.
-- No INSERT/UPDATE/DELETE, and no owner/suspension/approval internals
-- beyond the visibility predicates (approval_status, is_suspended).
GRANT SELECT (id, name, delivery_fee_mmk, delivery_minutes, sort_order, is_active)
  ON TABLE public.wards TO smh_api_runtime;
GRANT SELECT (id, name)
  ON TABLE public.shop_categories TO smh_api_runtime;
GRANT SELECT (id, ward_id, category_id, name, description, phone, address,
              landmark, cover_image_url, prep_minutes, min_order_mmk, is_open,
              open_time, close_time, closed_days, is_suspended, approval_status)
  ON TABLE public.shops TO smh_api_runtime;
GRANT SELECT (shop_id, name, sort_order)
  ON TABLE public.shop_menu_categories TO smh_api_runtime;
GRANT SELECT (id, shop_id, name, description, price_mmk, category_name,
              photo_url, is_available, is_popular, options, option_prices, is_archived)
  ON TABLE public.menu_items TO smh_api_runtime;

INSERT INTO public.schema_migrations(version, name) VALUES (7, 'catalogue_read_grants') ON CONFLICT (version) DO NOTHING;
