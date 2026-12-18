-- =====================================================================
-- ရွှေမိုင်းဆတ် (Shwe Mong Hsat) — Supabase schema
-- =====================================================================
-- ဒီဖိုင်တစ်ခုလုံးကို Supabase Dashboard → SQL Editor မှာ paste လုပ်ပြီး
-- Run နှိပ်လိုက်ရုံပါပဲ။ တစ်ကြိမ်တည်း run ရင် ရပါတယ်။
-- (ထပ်ပြီး run မိရင်လည်း error မတက်အောင် idempotent ရေးထားပါတယ်။)
--
-- လုံခြုံရေး မှတ်ချက်:
--   * App ထဲမှာ anon / publishable key ပဲ သုံးပါတယ်။ အဲဒီ key က
--     လူတိုင်းမြင်ရတဲ့ key ဖြစ်ပြီး data ကို Row Level Security (RLS)
--     policy တွေကပဲ ကာကွယ်ပေးပါတယ်။
--   * service_role key ကို app ထဲ၊ GitHub ထဲ လုံးဝ မထည့်ပါနဲ့။
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------
-- id တွေကို text သုံးထားပါတယ် — app ထဲက နမူနာ id တွေ (ဥပမာ
-- 'shop-shwe') နဲ့ရော၊ အသစ်ဖန်တီးတဲ့ uuid စာသားနဲ့ရော ကိုက်အောင်ပါ။
-- profiles.id ကတော့ auth.users နဲ့ ချိတ်ထားလို့ uuid ဖြစ်ပါတယ်။

create table if not exists public.wards (
  id               text primary key default gen_random_uuid()::text,
  name             text not null,
  delivery_fee     integer not null default 0 check (delivery_fee >= 0),
  delivery_minutes integer not null default 20 check (delivery_minutes > 0),
  is_demo          boolean not null default false,
  created_at       timestamptz not null default now()
);

create table if not exists public.riders (
  id           text primary key default gen_random_uuid()::text,
  user_id      uuid unique references auth.users (id) on delete set null,
  name         text not null,
  phone        text not null default '',
  vehicle_note text not null default '',
  is_active    boolean not null default true,
  is_demo      boolean not null default false,
  created_at   timestamptz not null default now()
);

create table if not exists public.shops (
  id           text primary key default gen_random_uuid()::text,
  owner_id     uuid references auth.users (id) on delete set null,
  ward_id      text references public.wards (id) on delete set null,
  name         text not null,
  category     text not null default 'အခြား',
  description  text not null default '',
  prep_minutes integer not null default 15 check (prep_minutes > 0),
  is_open      boolean not null default true,
  is_demo      boolean not null default false,
  created_at   timestamptz not null default now()
);

create table if not exists public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  role       text not null default 'customer'
             check (role in ('customer', 'shop_owner', 'rider', 'admin')),
  name       text not null default '',
  phone      text not null default '',
  shop_id    text references public.shops (id) on delete set null,
  rider_id   text references public.riders (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.menu_items (
  id           text primary key default gen_random_uuid()::text,
  shop_id      text not null references public.shops (id) on delete cascade,
  name         text not null,
  price        integer not null check (price >= 0),
  category     text not null default 'အခြား',
  description  text not null default '',
  photo_url    text,
  options      jsonb not null default '[]'::jsonb,
  is_available boolean not null default true,
  is_demo      boolean not null default false,
  created_at   timestamptz not null default now()
);

create table if not exists public.orders (
  id                  text primary key default gen_random_uuid()::text,
  code                text not null unique,
  customer_id         uuid references auth.users (id) on delete set null,
  shop_id             text not null references public.shops (id),
  shop_name           text not null default '',
  rider_id            text references public.riders (id) on delete set null,
  rider_name          text,
  rider_phone         text,
  customer_name       text not null,
  phone               text not null,
  ward_id             text references public.wards (id) on delete set null,
  ward_name           text not null default '',
  address             text not null default '',
  landmark            text not null default '',
  note                text not null default '',
  payment_method      text not null default 'cod'
                      check (payment_method in ('cod', 'kbzpay', 'wave')),
  status              text not null default 'pending'
                      check (status in ('pending', 'accepted', 'preparing',
                        'ready', 'assigned', 'picked_up', 'delivered',
                        'delivery_failed', 'rejected', 'cancelled')),
  subtotal            integer not null check (subtotal >= 0),
  delivery_fee        integer not null check (delivery_fee >= 0),
  total               integer not null check (total >= 0),
  eta_minutes         integer not null default 0,
  placed_at           timestamptz not null default now(),
  eta_deadline        timestamptz not null default now(),
  accept_deadline     timestamptz not null default now(),
  history             jsonb not null default '[]'::jsonb,
  end_reason          text,
  assigned_at         timestamptz,
  ready_at            timestamptz,
  picked_up_at        timestamptz,
  delivered_at        timestamptz,
  cod_collected       integer,
  cod_note            text,
  delivery_fail_reason text,
  failed_at           timestamptz,
  is_demo             boolean not null default false,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table if not exists public.order_items (
  id         text primary key default gen_random_uuid()::text,
  order_id   text not null references public.orders (id) on delete cascade,
  item_id    text,
  name       text not null,
  option     text,
  unit_price integer not null check (unit_price >= 0),
  qty        integer not null check (qty > 0)
);

create table if not exists public.settings (
  id                     integer primary key check (id = 1),
  city_name              text not null default 'မိုင်းဆတ်',
  accept_timeout_minutes integer not null default 10
                         check (accept_timeout_minutes between 1 and 120),
  -- null = commission မသတ်မှတ်ရသေး (ငွေရှင်းတမ်းမှာ မတွက်ပြပါ)
  commission_percent     numeric check (commission_percent is null
                         or (commission_percent >= 0 and commission_percent <= 100))
);

insert into public.settings (id) values (1) on conflict (id) do nothing;

create index if not exists orders_customer_idx on public.orders (customer_id);
create index if not exists orders_shop_idx     on public.orders (shop_id);
create index if not exists orders_rider_idx    on public.orders (rider_id);
create index if not exists orders_status_idx   on public.orders (status);
create index if not exists order_items_order_idx on public.order_items (order_id);
create index if not exists menu_items_shop_idx on public.menu_items (shop_id);
create index if not exists shops_owner_idx     on public.shops (owner_id);

-- ---------------------------------------------------------------------
-- 2. Helper functions (RLS policy တွေထဲမှာ သုံးဖို့)
-- ---------------------------------------------------------------------

create or replace function public.current_role()
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select role from public.profiles where id = auth.uid()), 'customer')
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.current_role() = 'admin'
$$;

create or replace function public.my_shop_id()
returns text language sql stable security definer set search_path = public as $$
  select shop_id from public.profiles where id = auth.uid()
$$;

create or replace function public.my_rider_id()
returns text language sql stable security definer set search_path = public as $$
  select rider_id from public.profiles where id = auth.uid()
$$;

-- အကောင့်အသစ်ဖွင့်တိုင်း profile အလိုအလျောက် ဖန်တီးပေးတယ်။
-- role က အမြဲတမ်း 'customer' ပဲ — admin/shop_owner/rider ဖြစ်ဖို့
-- admin က promotion SQL နဲ့ ပြောင်းပေးရပါတယ် (docs/SUPABASE_SETUP.md ကြည့်ပါ)။
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, role, name, phone)
  values (
    new.id,
    'customer',
    coalesce(new.raw_user_meta_data ->> 'name', ''),
    coalesce(new.raw_user_meta_data ->> 'phone', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- 3. Order status transition guard
-- ---------------------------------------------------------------------
-- App ထဲက logic နဲ့ အတူတူပါပဲ — ဒါပေမယ့် server ဘက်မှာပါ
-- ပိတ်ထားတာမို့ တစ်ယောက်ယောက်က API ကို တိုက်ရိုက်ခေါ်ပြီးတောင်
-- မမှန်တဲ့ အခြေအနေ ပြောင်းလို့မရပါဘူး။ Admin ကတော့ ပြင်ဆင်နိုင်ဖို့
-- ကျော်ခွင့်ရှိပါတယ်။

create or replace function public.guard_order_transition()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  allowed boolean;
begin
  if public.is_admin() then
    new.updated_at := now();
    return new;
  end if;
  if old.status = new.status then
    -- အခြေအနေမပြောင်းဘဲ တခြားအချက်ပြင်တာ (ဥပမာ rider ကြိုခန့်တာ)
    new.updated_at := now();
    return new;
  end if;
  allowed := case old.status
    when 'pending'         then new.status in ('accepted', 'rejected', 'cancelled')
    when 'accepted'        then new.status in ('preparing', 'ready', 'cancelled')
    when 'preparing'       then new.status in ('ready', 'cancelled')
    when 'ready'           then new.status in ('assigned', 'cancelled')
    when 'assigned'        then new.status in ('picked_up', 'ready', 'delivery_failed', 'cancelled')
    when 'picked_up'       then new.status in ('delivered', 'delivery_failed')
    when 'delivery_failed' then new.status in ('assigned', 'ready', 'cancelled')
    else false  -- delivered / rejected / cancelled က နောက်ဆုံးအခြေအနေ
  end;
  if not allowed then
    raise exception 'Order status % -> % ပြောင်းလို့မရပါ', old.status, new.status;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists orders_guard_transition on public.orders;
create trigger orders_guard_transition
  before update on public.orders
  for each row execute function public.guard_order_transition();

-- ဆိုင်က သတ်မှတ်ချိန်အတွင်း မလက်ခံတဲ့ order တွေကို ပယ်ပေးတဲ့ function။
-- App ဖွင့်ထားတဲ့အချိန်မှာလည်း app ကိုယ်တိုင် ပယ်ပေးပါတယ်။ Server ဘက်က
-- အလိုအလျောက် run ချင်ရင် အောက်ဆုံး pg_cron အပိုင်းကို ဖွင့်ပါ။
create or replace function public.auto_cancel_stale_orders()
returns integer language plpgsql security definer set search_path = public as $$
declare
  n integer;
begin
  update public.orders
     set status = 'cancelled',
         end_reason = 'ဆိုင်က သတ်မှတ်ချိန်အတွင်း မလက်ခံလို့ အလိုအလျောက် ပယ်လိုက်ပါတယ်',
         updated_at = now()
   where status = 'pending' and accept_deadline < now();
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Row Level Security
-- ---------------------------------------------------------------------

alter table public.profiles    enable row level security;
alter table public.wards       enable row level security;
alter table public.shops       enable row level security;
alter table public.menu_items  enable row level security;
alter table public.riders      enable row level security;
alter table public.orders      enable row level security;
alter table public.order_items enable row level security;
alter table public.settings    enable row level security;

-- profiles: ကိုယ့် profile ကိုယ်ကြည့်/ပြင် (role/shop/rider ကို ကိုယ်တိုင်
-- ပြောင်းလို့မရ — အဲဒါ admin ပဲ လုပ်နိုင်တယ်)
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
  for select using (id = auth.uid() or public.is_admin());
drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles
  for insert with check (id = auth.uid() and role = 'customer');
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update using (id = auth.uid() or public.is_admin())
  with check (
    public.is_admin()
    or (id = auth.uid()
        and role = public.current_role()
        and shop_id is not distinct from public.my_shop_id()
        and rider_id is not distinct from public.my_rider_id())
  );
drop policy if exists profiles_admin_all on public.profiles;
create policy profiles_admin_all on public.profiles
  for all using (public.is_admin()) with check (public.is_admin());

-- wards / settings: လူတိုင်းဖတ်လို့ရ၊ admin ပဲ ပြင်လို့ရ
drop policy if exists wards_read on public.wards;
create policy wards_read on public.wards for select using (true);
drop policy if exists wards_admin_write on public.wards;
create policy wards_admin_write on public.wards
  for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists settings_read on public.settings;
create policy settings_read on public.settings for select using (true);
drop policy if exists settings_admin_write on public.settings;
create policy settings_admin_write on public.settings
  for all using (public.is_admin()) with check (public.is_admin());

-- shops: လူတိုင်းဖတ်လို့ရ၊ ဆိုင်ရှင်က ကိုယ့်ဆိုင်ကိုယ်ပြင်၊ admin အကုန်ရ
drop policy if exists shops_read on public.shops;
create policy shops_read on public.shops for select using (true);
drop policy if exists shops_owner_insert on public.shops;
create policy shops_owner_insert on public.shops
  for insert with check (public.is_admin() or owner_id = auth.uid());
drop policy if exists shops_owner_update on public.shops;
create policy shops_owner_update on public.shops
  for update using (public.is_admin() or owner_id = auth.uid())
  with check (public.is_admin() or owner_id = auth.uid());
drop policy if exists shops_admin_delete on public.shops;
create policy shops_admin_delete on public.shops
  for delete using (public.is_admin());

-- menu_items: လူတိုင်းဖတ်လို့ရ၊ ဆိုင်ရှင်က ကိုယ့်ဆိုင် menu ကိုယ်စီမံ
drop policy if exists menu_read on public.menu_items;
create policy menu_read on public.menu_items for select using (true);
drop policy if exists menu_owner_write on public.menu_items;
create policy menu_owner_write on public.menu_items
  for all using (
    public.is_admin()
    or exists (select 1 from public.shops s
               where s.id = menu_items.shop_id and s.owner_id = auth.uid())
  )
  with check (
    public.is_admin()
    or exists (select 1 from public.shops s
               where s.id = menu_items.shop_id and s.owner_id = auth.uid())
  );

-- riders: admin စီမံ၊ rider ကိုယ်တိုင်က ကိုယ့်အချက်ကြည့်လို့ရ။
-- ဆိုင်ရှင်/customer က order ထဲက rider နာမည်/ဖုန်း snapshot ကိုပဲ မြင်ရတယ်။
drop policy if exists riders_select on public.riders;
create policy riders_select on public.riders
  for select using (public.is_admin() or user_id = auth.uid()
                    or id = public.my_rider_id());
drop policy if exists riders_admin_write on public.riders;
create policy riders_admin_write on public.riders
  for all using (public.is_admin()) with check (public.is_admin());

-- orders:
--   customer — ကိုယ့် order ကိုယ်တင်/ကြည့်၊ pending တုန်း ပယ်လို့ရ
--   shop owner — ကိုယ့်ဆိုင် order ကြည့်/အခြေအနေပြောင်း
--   rider — ကိုယ့်ကိုခန့်ထားတဲ့ order ကြည့်/အခြေအနေပြောင်း
--   admin — အကုန်ရ
drop policy if exists orders_select on public.orders;
create policy orders_select on public.orders
  for select using (
    public.is_admin()
    or customer_id = auth.uid()
    or shop_id = public.my_shop_id()
    or exists (select 1 from public.shops s
               where s.id = orders.shop_id and s.owner_id = auth.uid())
    or rider_id = public.my_rider_id()
  );
drop policy if exists orders_insert_customer on public.orders;
create policy orders_insert_customer on public.orders
  for insert with check (
    public.is_admin()
    or (customer_id = auth.uid() and status = 'pending')
  );
drop policy if exists orders_update on public.orders;
create policy orders_update on public.orders
  for update using (
    public.is_admin()
    or (customer_id = auth.uid() and status = 'pending')
    or shop_id = public.my_shop_id()
    or exists (select 1 from public.shops s
               where s.id = orders.shop_id and s.owner_id = auth.uid())
    or rider_id = public.my_rider_id()
  )
  with check (
    public.is_admin()
    or customer_id = auth.uid()
    or shop_id = public.my_shop_id()
    or exists (select 1 from public.shops s
               where s.id = orders.shop_id and s.owner_id = auth.uid())
    or rider_id = public.my_rider_id()
  );
drop policy if exists orders_admin_delete on public.orders;
create policy orders_admin_delete on public.orders
  for delete using (public.is_admin());

-- order_items: order ကိုမြင်ရတဲ့သူ မြင်ရ၊ တင်တဲ့သူက order တင်ချိန်ထည့်ရ
drop policy if exists order_items_select on public.order_items;
create policy order_items_select on public.order_items
  for select using (
    exists (select 1 from public.orders o where o.id = order_items.order_id)
  );
drop policy if exists order_items_insert on public.order_items;
create policy order_items_insert on public.order_items
  for insert with check (
    public.is_admin()
    or exists (select 1 from public.orders o
               where o.id = order_items.order_id and o.customer_id = auth.uid())
  );
drop policy if exists order_items_admin_write on public.order_items;
create policy order_items_admin_write on public.order_items
  for all using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------
-- 5. Realtime (order အခြေအနေ စက်အချင်းချင်း ချက်ချင်းပေါ်ဖို့)
-- ---------------------------------------------------------------------

do $$
begin
  alter publication supabase_realtime add table public.orders;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.order_items;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.shops;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.menu_items;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.wards;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.riders;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.settings;
exception when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------------
-- 6. Storage — menu ပုံတွေအတွက် 'menu-photos' bucket
-- ---------------------------------------------------------------------
-- ဒီ SQL က bucket ကိုပါ ဖန်တီးပေးပါတယ်။ (Dashboard → Storage မှာ
-- ကိုယ်တိုင် ဖန်တီးလည်း ရပါတယ် — နာမည် အတိအကျ 'menu-photos' ဖြစ်ရပါမယ်။)
-- ပုံတွေကို လူတိုင်းကြည့်လို့ရပြီး ဆိုင်ရှင်/admin ပဲ တင်လို့ရပါတယ်။

insert into storage.buckets (id, name, public)
values ('menu-photos', 'menu-photos', true)
on conflict (id) do nothing;

drop policy if exists menu_photos_read on storage.objects;
create policy menu_photos_read on storage.objects
  for select using (bucket_id = 'menu-photos');
drop policy if exists menu_photos_write on storage.objects;
create policy menu_photos_write on storage.objects
  for all using (
    bucket_id = 'menu-photos'
    and (public.is_admin() or public.current_role() = 'shop_owner')
  )
  with check (
    bucket_id = 'menu-photos'
    and (public.is_admin() or public.current_role() = 'shop_owner')
  );

-- ---------------------------------------------------------------------
-- 7. နမူနာ data (ရွေးချယ်ခွင့် — မလိုရင် ဒီအပိုင်းကို ဖျက်ပြီး run ပါ)
-- ---------------------------------------------------------------------
-- App ထဲက နမူနာဆိုင်တွေနဲ့ အတူတူပါပဲ။ တကယ့်ဆိုင်တွေ ထည့်ပြီးရင်
-- Admin အပိုင်းကနေ နမူနာတွေကို ဖျက်လိုက်လို့ရပါတယ်။

insert into public.wards (id, name, delivery_fee, delivery_minutes, is_demo) values
  ('ward-1', 'ရပ်ကွက် (၁)', 1000, 20, true),
  ('ward-2', 'ရပ်ကွက် (၂)', 1500, 30, true),
  ('ward-3', 'ရပ်ကွက် (၃)', 2000, 40, true)
on conflict (id) do nothing;

insert into public.shops (id, ward_id, name, category, description, prep_minutes, is_open, is_demo) values
  ('shop-shwe', 'ward-1', 'ရွှေတောင် စားသောက်ဆိုင်', 'မြန်မာစာ', 'နမူနာဆိုင် — ထမင်းဟင်း၊ ကြက်သားဟင်း', 15, true, true),
  ('shop-shan', 'ward-2', 'ရှမ်းတောင်တန်း ရှမ်းခေါက်ဆွဲ', 'ရှမ်းစာ', 'နမူနာဆိုင် — ရှမ်းခေါက်ဆွဲ၊ တိုဟူးနွေး', 10, true, true),
  ('shop-grill', 'ward-1', 'ညဈေး အကင်ဆိုင်', 'အကင်', 'နမူနာဆိုင် — ကြက်ကင်၊ ဝက်ကင်', 25, true, true),
  ('shop-tea', 'ward-3', 'မနက်ခင်း လက်ဖက်ရည်ဆိုင်', 'လက်ဖက်ရည်ဆိုင်', 'နမူနာဆိုင် — လက်ဖက်ရည်၊ မုန့်ဟင်းခါး', 10, false, true)
on conflict (id) do nothing;

insert into public.menu_items (id, shop_id, name, price, category, description, options, is_available, is_demo) values
  ('item-rice-chicken', 'shop-shwe', 'ကြက်သားဟင်း + ထမင်း', 4500, 'ထမင်းဟင်း', 'ကြက်သားဆီပြန်၊ ထမင်းဖြူ', '["အစပ်နည်း","အစပ်ပုံမှန်","အစပ်များ"]'::jsonb, true, true),
  ('item-pork', 'shop-shwe', 'ဝက်သားဟင်း + ထမင်း', 5000, 'ထမင်းဟင်း', 'ဝက်သားအချိုချက်', '[]'::jsonb, true, true),
  ('item-salad', 'shop-shwe', 'လက်ဖက်သုပ်', 2500, 'အသုပ်', 'လက်ဖက်၊ ပဲကြော်၊ ခရမ်းချဉ်သီး', '[]'::jsonb, false, true),
  ('item-shan-noodle', 'shop-shan', 'ရှမ်းခေါက်ဆွဲ (ကြက်)', 3500, 'ခေါက်ဆွဲ', 'ကြက်သားနဲ့ ရှမ်းခေါက်ဆွဲ', '["အရည်နဲ့","အရည်မပါ"]'::jsonb, true, true),
  ('item-tohu', 'shop-shan', 'တိုဟူးနွေး', 3000, 'ခေါက်ဆွဲ', 'တိုဟူးနွေး ပူပူလေး', '[]'::jsonb, true, true),
  ('item-grill-chicken', 'shop-grill', 'ကြက်တောင်ပံကင် (၅ ချောင်း)', 6000, 'အကင်', 'မီးကင် ကြက်တောင်ပံ', '[]'::jsonb, true, true),
  ('item-grill-pork', 'shop-grill', 'ဝက်သားကင်', 7000, 'အကင်', 'ဝက်သုံးထပ်သားကင်', '[]'::jsonb, true, true),
  ('item-tea', 'shop-tea', 'လက်ဖက်ရည်', 1500, 'အချိုရည်', 'နို့ဆီ လက်ဖက်ရည်', '[]'::jsonb, true, true),
  ('item-mohinga', 'shop-tea', 'မုန့်ဟင်းခါး', 3000, 'မုန့်ဟင်းခါး', 'ငါးခူ မုန့်ဟင်းခါး', '[]'::jsonb, true, true)
on conflict (id) do nothing;

insert into public.riders (id, name, phone, vehicle_note, is_active, is_demo) values
  ('rider-demo-1', 'နမူနာ Rider ကိုအောင်', '09111111111', 'ဆိုင်ကယ်', true, true),
  ('rider-demo-2', 'နမူနာ Rider မသီတာ', '09222222222', 'ဆိုင်ကယ်', true, true),
  ('rider-demo-3', 'နမူနာ Rider ကိုဇော်', '09333333333', 'စက်ဘီး', false, true)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 8. (ရွေးချယ်ခွင့်) pg_cron — ဆိုင်မလက်ခံတဲ့ order အလိုအလျောက် ပယ်ဖို့
-- ---------------------------------------------------------------------
-- သုံးချင်ရင် Dashboard → Database → Extensions မှာ pg_cron ကို ဖွင့်ပြီး
-- အောက်က စာကြောင်းတွေရဲ့ -- ကို ဖယ်ပြီး run ပါ။
--
-- select cron.schedule('auto-cancel-orders', '* * * * *',
--   $$select public.auto_cancel_stale_orders()$$);
