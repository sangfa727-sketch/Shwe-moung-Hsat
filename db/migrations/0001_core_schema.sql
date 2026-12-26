-- Shwe Mong Hsat — PostgreSQL core schema (development-first).
-- Auth identity is owned by Neon Managed Auth; application authorization is not.
CREATE TABLE IF NOT EXISTS public.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.profiles (
  user_id uuid PRIMARY KEY REFERENCES neon_auth."user"(id) ON DELETE CASCADE,
  display_name text NOT NULL DEFAULT '',
  phone text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_roles (
  user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('customer','shop_owner','rider','admin')),
  granted_at timestamptz NOT NULL DEFAULT now(),
  granted_by uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  PRIMARY KEY (user_id, role)
);

CREATE TABLE IF NOT EXISTS public.wards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  delivery_fee_mmk bigint NOT NULL DEFAULT 0 CHECK (delivery_fee_mmk >= 0),
  delivery_minutes integer NOT NULL CHECK (delivery_minutes >= 0),
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.shop_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  icon text NOT NULL DEFAULT '',
  color text NOT NULL DEFAULT '',
  photo_url text,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.shops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE RESTRICT,
  ward_id uuid NOT NULL REFERENCES public.wards(id) ON DELETE RESTRICT,
  category_id uuid REFERENCES public.shop_categories(id) ON DELETE SET NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  phone text,
  address text,
  landmark text,
  cover_image_url text,
  prep_minutes integer NOT NULL DEFAULT 0 CHECK (prep_minutes >= 0),
  min_order_mmk bigint NOT NULL DEFAULT 0 CHECK (min_order_mmk >= 0),
  is_open boolean NOT NULL DEFAULT false,
  open_time time,
  close_time time,
  closed_days smallint[] NOT NULL DEFAULT '{}',
  is_suspended boolean NOT NULL DEFAULT false,
  suspend_reason text,
  approval_status text NOT NULL DEFAULT 'pending'
    CHECK (approval_status IN ('pending','approved','rejected')),
  rejection_reason text,
  applied_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (cardinality(closed_days) <= 7),
  CHECK (closed_days <@ ARRAY[0,1,2,3,4,5,6]::smallint[])
);
CREATE INDEX IF NOT EXISTS shops_owner_idx ON public.shops(owner_user_id);
CREATE INDEX IF NOT EXISTS shops_ward_approval_idx ON public.shops(ward_id, approval_status);

CREATE TABLE IF NOT EXISTS public.shop_menu_categories (
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  name text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  PRIMARY KEY (shop_id, name)
);

CREATE TABLE IF NOT EXISTS public.menu_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE RESTRICT,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  price_mmk bigint NOT NULL CHECK (price_mmk >= 0),
  category_name text NOT NULL DEFAULT 'အခြား',
  photo_url text,
  is_available boolean NOT NULL DEFAULT true,
  is_popular boolean NOT NULL DEFAULT false,
  options jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(options) = 'array'),
  option_prices jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(option_prices) = 'object'),
  is_archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, shop_id)
);
CREATE INDEX IF NOT EXISTS menu_items_shop_available_idx ON public.menu_items(shop_id, is_available) WHERE is_archived = false;

CREATE TABLE IF NOT EXISTS public.riders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid UNIQUE REFERENCES public.profiles(user_id) ON DELETE RESTRICT,
  name text NOT NULL,
  phone text NOT NULL,
  vehicle_note text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  is_online boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS riders_active_online_idx ON public.riders(is_active, is_online);

CREATE TABLE IF NOT EXISTS public.app_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  city_name text NOT NULL DEFAULT 'မိုင်းဆတ်',
  accept_timeout_minutes integer NOT NULL DEFAULT 10 CHECK (accept_timeout_minutes BETWEEN 1 AND 120),
  commission_percent numeric(5,2) CHECK (commission_percent IS NULL OR commission_percent BETWEEN 0 AND 100),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.app_settings(id) VALUES (true) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  idempotency_key uuid NOT NULL,
  customer_user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE RESTRICT,
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE RESTRICT,
  shop_name_snapshot text NOT NULL,
  customer_name text NOT NULL,
  customer_phone text NOT NULL,
  ward_id uuid NOT NULL REFERENCES public.wards(id) ON DELETE RESTRICT,
  ward_name_snapshot text NOT NULL,
  delivery_address text NOT NULL,
  landmark text NOT NULL DEFAULT '',
  customer_note text NOT NULL DEFAULT '',
  payment_method text NOT NULL CHECK (payment_method IN ('cod','kbzpay','wave')),
  subtotal_mmk bigint NOT NULL CHECK (subtotal_mmk >= 0),
  delivery_fee_mmk bigint NOT NULL CHECK (delivery_fee_mmk >= 0),
  total_mmk bigint NOT NULL CHECK (total_mmk = subtotal_mmk + delivery_fee_mmk),
  eta_minutes integer NOT NULL CHECK (eta_minutes >= 0),
  placed_at timestamptz NOT NULL DEFAULT now(),
  eta_deadline timestamptz NOT NULL,
  accept_deadline timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN
    ('pending','accepted','preparing','ready','assigned','picked_up','delivered','delivery_failed','rejected','cancelled')),
  end_reason text,
  rider_id uuid REFERENCES public.riders(id) ON DELETE RESTRICT,
  rider_name_snapshot text,
  rider_phone_snapshot text,
  assigned_at timestamptz,
  ready_at timestamptz,
  picked_up_at timestamptz,
  delivered_at timestamptz,
  prep_extra_minutes integer NOT NULL DEFAULT 0 CHECK (prep_extra_minutes BETWEEN 0 AND 60),
  cod_collected_mmk bigint NOT NULL DEFAULT 0 CHECK (cod_collected_mmk >= 0),
  cod_note text,
  delivery_fail_reason text,
  failed_at timestamptz,
  picked_item_keys text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_user_id, idempotency_key),
  UNIQUE (id, shop_id),
  CHECK (payment_method = 'cod' OR cod_collected_mmk = 0),
  CHECK (status <> 'delivered' OR payment_method <> 'cod' OR cod_collected_mmk = total_mmk OR nullif(btrim(cod_note),'') IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS orders_customer_recent_idx ON public.orders(customer_user_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS orders_shop_status_idx ON public.orders(shop_id, status, placed_at DESC);
CREATE INDEX IF NOT EXISTS orders_rider_status_idx ON public.orders(rider_id, status, eta_deadline);
CREATE INDEX IF NOT EXISTS orders_delivered_at_idx ON public.orders(delivered_at) WHERE status = 'delivered';

CREATE TABLE IF NOT EXISTS public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL,
  shop_id uuid NOT NULL,
  menu_item_id uuid,
  item_name_snapshot text NOT NULL,
  option_snapshot text,
  unit_price_mmk bigint NOT NULL CHECK (unit_price_mmk >= 0),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  line_note text NOT NULL DEFAULT '',
  line_total_mmk bigint GENERATED ALWAYS AS (unit_price_mmk * quantity) STORED,
  FOREIGN KEY (order_id, shop_id) REFERENCES public.orders(id, shop_id) ON DELETE CASCADE,
  FOREIGN KEY (menu_item_id, shop_id) REFERENCES public.menu_items(id, shop_id) ON DELETE SET NULL (menu_item_id)
);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON public.order_items(order_id);

CREATE TABLE IF NOT EXISTS public.order_status_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('pending','accepted','preparing','ready','assigned','picked_up','delivered','delivery_failed','rejected','cancelled','unassigned')),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor_user_id uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  reason text
);
CREATE INDEX IF NOT EXISTS order_status_events_order_time_idx ON public.order_status_events(order_id, occurred_at);

CREATE TABLE IF NOT EXISTS public.order_rider_notes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  rider_id uuid NOT NULL REFERENCES public.riders(id) ON DELETE RESTRICT,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  note text NOT NULL CHECK (length(btrim(note)) BETWEEN 1 AND 1000)
);
CREATE INDEX IF NOT EXISTS order_rider_notes_order_time_idx ON public.order_rider_notes(order_id, occurred_at);

CREATE TABLE IF NOT EXISTS public.customer_addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE CASCADE,
  label text NOT NULL DEFAULT 'လိပ်စာ',
  ward_id uuid NOT NULL REFERENCES public.wards(id) ON DELETE RESTRICT,
  address text NOT NULL,
  landmark text NOT NULL DEFAULT '',
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS customer_one_default_address_idx ON public.customer_addresses(user_id) WHERE is_default;
CREATE INDEX IF NOT EXISTS customer_addresses_user_idx ON public.customer_addresses(user_id);

CREATE TABLE IF NOT EXISTS public.customer_favourite_shops (
  user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE CASCADE,
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, shop_id)
);

CREATE TABLE IF NOT EXISTS public.settlement_marks (
  settlement_date date NOT NULL,
  entity_kind text NOT NULL CHECK (entity_kind IN ('shop','rider')),
  entity_id uuid NOT NULL,
  paid_at timestamptz NOT NULL DEFAULT now(),
  marked_by uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE RESTRICT,
  PRIMARY KEY (settlement_date, entity_kind, entity_id)
);
CREATE INDEX IF NOT EXISTS settlement_marks_marked_by_idx ON public.settlement_marks(marked_by);

INSERT INTO public.schema_migrations(version, name) VALUES (1, 'core_schema') ON CONFLICT (version) DO NOTHING;
