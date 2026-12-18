-- Shwe-moung-Hsat — Milestone 1-3 schema (planned Supabase backend)
--
-- No Supabase project exists yet, so the app runs on on-device
-- persistence (see lib/store.ts). This file is the intended database shape
-- for when a Supabase project is connected, including Milestone 3 riders
-- and settlement columns.
--
-- RLS notes (enable before going live):
--   * wards / shops / menu_categories / menu_items: public SELECT for
--     browsing; INSERT/UPDATE/DELETE only for the owning shop user
--     (shops.owner_id = auth.uid()) or a platform admin.
--   * Ward and city settings: platform admin only.
--   * orders / order_items: customer sees own orders
--     (customer_id = auth.uid()); shop owner sees/updates orders for own
--     shops; platform admin sees all. Status changes should go through a
--     server-side function that enforces the transition rules and the
--     accept-timeout auto-cancel, never direct client updates of totals.
--   * Payment is manual confirmation only (COD / KBZPay / Wave recorded as
--     payment_method + amount due); no gateway columns until one exists.
--   * riders: platform admin manages; a rider user sees own assigned
--     orders only (orders.rider_id -> riders.user_id = auth.uid()) and may
--     transition assigned -> picked_up -> delivered/delivery_failed via a
--     server-side function, never by direct status updates. Customers see
--     rider name/phone only on their own assigned orders.
--   * Settlement is a read model over delivered orders (see
--     lib/rider-logic.ts settlementForDay); commission_percent stays NULL
--     until the business model is decided — do not default it to a rate.
--   * Never expose the service-role key in the client.

create extension if not exists pgcrypto;

create table if not exists public.city_settings (
  id boolean primary key default true check (id),
  city_name text not null default '',
  accept_timeout_minutes integer not null default 10
    check (accept_timeout_minutes between 1 and 120),
  commission_percent numeric check (commission_percent is null or commission_percent between 0 and 100), -- null = not set yet
  updated_at timestamptz not null default now()
);

create table if not exists public.wards (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  delivery_fee integer not null check (delivery_fee >= 0),        -- MMK
  delivery_minutes integer not null check (delivery_minutes > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.shops (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users (id) on delete set null,
  ward_id uuid not null references public.wards (id) on delete restrict,
  name text not null,
  category text not null default 'အခြား',
  description text not null default '',
  prep_minutes integer not null default 15 check (prep_minutes >= 0),
  is_open boolean not null default true,
  is_approved boolean not null default false,  -- platform admin approval (M2)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.menu_categories (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  name text not null,
  sort_order integer not null default 0,
  unique (shop_id, name)
);

create table if not exists public.menu_items (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  category_id uuid references public.menu_categories (id) on delete set null,
  name text not null,
  price integer not null check (price > 0),                        -- MMK
  description text not null default '',
  photo_path text,  -- Supabase Storage object path, not a data URL
  is_available boolean not null default true,
  options jsonb not null default '[]'::jsonb,  -- e.g. ["အစပ်နည်း","အစပ်များ"]
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists shops_ward_id_idx on public.shops (ward_id);
create index if not exists menu_items_shop_id_idx on public.menu_items (shop_id);

alter table public.city_settings enable row level security;
alter table public.wards enable row level security;
alter table public.shops enable row level security;
alter table public.menu_categories enable row level security;
alter table public.menu_items enable row level security;

-- Public browsing (writes stay closed until owner/admin policies land with auth).
create policy "public read city_settings" on public.city_settings for select using (true);
create policy "public read wards" on public.wards for select using (true);
create policy "public read shops" on public.shops for select using (true);
create policy "public read menu_categories" on public.menu_categories for select using (true);
create policy "public read menu_items" on public.menu_items for select using (true);

-- ------------------------- Milestone 2: orders -------------------------

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,                    -- e.g. SMH-20261219-003
  shop_id uuid not null references public.shops (id) on delete restrict,
  shop_name text not null,                      -- snapshot
  customer_id uuid references auth.users (id) on delete set null,
  customer_name text not null,
  phone text not null,
  ward_id uuid not null references public.wards (id) on delete restrict,
  ward_name text not null,                      -- snapshot
  address text not null,
  landmark text not null default '',
  note text not null default '',
  payment_method text not null check (payment_method in ('cod', 'kbzpay', 'wave')),
  subtotal integer not null check (subtotal >= 0),       -- MMK
  delivery_fee integer not null check (delivery_fee >= 0),
  total integer not null check (total >= 0),             -- amount due
  eta_minutes integer not null check (eta_minutes > 0),
  placed_at timestamptz not null default now(),
  eta_deadline timestamptz not null,            -- time promise
  accept_deadline timestamptz not null,         -- auto-cancel after this
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'preparing', 'ready', 'rejected', 'cancelled')),
  end_reason text,
  history jsonb not null default '[]'::jsonb,   -- [{status, at, reason?}]
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  menu_item_id uuid references public.menu_items (id) on delete set null,
  name text not null,                           -- snapshot
  option text,
  unit_price integer not null check (unit_price > 0),  -- MMK snapshot
  qty integer not null check (qty > 0)
);

create index if not exists orders_shop_status_idx on public.orders (shop_id, status);
create index if not exists orders_status_deadline_idx on public.orders (status, accept_deadline);
create index if not exists orders_customer_idx on public.orders (customer_id);
create index if not exists order_items_order_id_idx on public.order_items (order_id);

alter table public.orders enable row level security;
alter table public.order_items enable row level security;

-- No public policies for orders: reads/writes stay closed until customer /
-- shop-owner / admin policies land together with real auth. Do not add a
-- permissive policy here just to make the client work.

-- --------------------- Milestone 3: riders + settlement ---------------------

create table if not exists public.riders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null, -- real rider account later
  name text not null,
  phone text not null,
  vehicle_note text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Order rider/delivery columns (additive; M2 rows keep nulls).
alter table public.orders add column if not exists rider_id uuid references public.riders (id) on delete set null;
alter table public.orders add column if not exists rider_name text;   -- snapshot at assignment
alter table public.orders add column if not exists rider_phone text;  -- snapshot at assignment
alter table public.orders add column if not exists assigned_at timestamptz;
alter table public.orders add column if not exists ready_at timestamptz;
alter table public.orders add column if not exists picked_up_at timestamptz;
alter table public.orders add column if not exists delivered_at timestamptz;
alter table public.orders add column if not exists cod_collected integer check (cod_collected is null or cod_collected >= 0);
alter table public.orders add column if not exists cod_note text;     -- required when cod_collected <> total
alter table public.orders add column if not exists delivery_fail_reason text;
alter table public.orders add column if not exists failed_at timestamptz;

-- Widen the status check for the rider flow.
alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders add constraint orders_status_check
  check (status in ('pending', 'accepted', 'preparing', 'ready', 'assigned',
                    'picked_up', 'delivered', 'delivery_failed', 'rejected', 'cancelled'));

create index if not exists orders_rider_status_idx on public.orders (rider_id, status);
create index if not exists orders_delivered_at_idx on public.orders (delivered_at);

alter table public.riders enable row level security;
-- No public policies for riders/orders delivery columns: reads/writes stay
-- closed until admin / rider / customer policies land together with real
-- auth. Settlement reporting must run server-side (admin) over delivered
-- orders; delivery_fee stays its own column and commission is computed
-- only when city_settings.commission_percent is not null.
