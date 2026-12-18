-- Shwe-moung-Hsat — Milestone 1 schema (planned Supabase backend)
--
-- No Supabase project exists yet, so Milestone 1 runs on on-device
-- persistence (see lib/store.ts). This file is the intended database shape
-- for when a Supabase project is connected. Orders/riders/settlement tables
-- arrive in Milestone 2-3 and are deliberately not defined here yet.
--
-- RLS notes (enable before going live):
--   * wards / shops / menu_categories / menu_items: public SELECT for
--     browsing; INSERT/UPDATE/DELETE only for the owning shop user
--     (shops.owner_id = auth.uid()) or a platform admin.
--   * Ward and city settings: platform admin only.
--   * Never expose the service-role key in the client.

create extension if not exists pgcrypto;

create table if not exists public.city_settings (
  id boolean primary key default true check (id),
  city_name text not null default '',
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
