import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleOrders } from "../backend/neon-function/orders.mjs";
import { handleRider } from "../backend/neon-function/rider.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "backend", "neon-function", "package.json"));
const { Pool } = require("pg");
const connectionString = process.env.SMH_TEST_DATABASE_URL;
if (!connectionString) throw new Error("SMH_TEST_DATABASE_URL is required");
const target = new URL(connectionString);
if (!["localhost", "127.0.0.1", "::1"].includes(target.hostname)
  || target.pathname !== "/shwe_mong_hsat_test"
  || (target.port && target.port !== "5432")) {
  throw new Error("Refusing destructive tenant integration test outside the dedicated local test database");
}

const pool = new Pool({ connectionString, max: 6, application_name: "smh-tenant-postgres-integration-test" });
const ids = {
  customerA: "10000000-0000-4000-8000-000000000001",
  customerB: "10000000-0000-4000-8000-000000000002",
  ownerA: "20000000-0000-4000-8000-000000000001",
  ownerB: "20000000-0000-4000-8000-000000000002",
  riderUserA: "30000000-0000-4000-8000-000000000001",
  riderUserB: "30000000-0000-4000-8000-000000000002",
  riderA: "31000000-0000-4000-8000-000000000001",
  riderB: "31000000-0000-4000-8000-000000000002",
  shopA: "40000000-0000-4000-8000-000000000001",
  shopB: "40000000-0000-4000-8000-000000000002",
  ward: "50000000-0000-4000-8000-000000000001",
  orderA: "60000000-0000-4000-8000-000000000001",
  orderB: "60000000-0000-4000-8000-000000000002",
  itemA: "70000000-0000-4000-8000-000000000001",
  itemB: "70000000-0000-4000-8000-000000000002",
};
const verifiedUser = (id) => ({
  id,
  jwtClaims: { sub: id, iss: "https://auth.example.test", aud: "https://auth.example.test", exp: Math.floor(Date.now() / 1000) + 3600 },
});
const url = (pathname) => new URL(`https://api.example.test${pathname}`);
const orderCall = (id, method, pathname, body) => handleOrders({ pool, user: verifiedUser(id), method, url: url(pathname), body });
const riderCall = (id, method, pathname, body) => handleRider({ pool, user: verifiedUser(id), method, url: url(pathname), body });

async function setup() {
  await pool.query(`
    DROP TABLE IF EXISTS public.order_status_events, public.order_items, public.orders,
      public.riders, public.shops, public.wards, public.user_roles CASCADE;
    CREATE TABLE public.user_roles (user_id uuid NOT NULL, role text NOT NULL, PRIMARY KEY (user_id, role));
    CREATE TABLE public.wards (
      id uuid PRIMARY KEY, name text NOT NULL, delivery_fee_mmk bigint NOT NULL DEFAULT 0,
      delivery_minutes integer NOT NULL DEFAULT 0, is_active boolean NOT NULL DEFAULT true
    );
    CREATE TABLE public.shops (
      id uuid PRIMARY KEY, owner_user_id uuid NOT NULL, name text NOT NULL,
      phone text, address text, landmark text
    );
    CREATE TABLE public.riders (
      id uuid PRIMARY KEY, user_id uuid UNIQUE NOT NULL, name text NOT NULL, phone text NOT NULL,
      vehicle_note text NOT NULL DEFAULT '', is_active boolean NOT NULL DEFAULT true,
      is_online boolean NOT NULL DEFAULT true, updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE public.orders (
      id uuid PRIMARY KEY, code text NOT NULL UNIQUE, shop_id uuid NOT NULL REFERENCES public.shops(id),
      shop_name_snapshot text NOT NULL, customer_user_id uuid NOT NULL, customer_name text NOT NULL,
      customer_phone text NOT NULL, ward_id uuid NOT NULL REFERENCES public.wards(id),
      ward_name_snapshot text NOT NULL, delivery_address text NOT NULL, landmark text NOT NULL DEFAULT '',
      customer_note text NOT NULL DEFAULT '', payment_method text NOT NULL,
      subtotal_mmk bigint NOT NULL, delivery_fee_mmk bigint NOT NULL, total_mmk bigint NOT NULL,
      eta_minutes integer NOT NULL, placed_at timestamptz NOT NULL DEFAULT now(),
      eta_deadline timestamptz NOT NULL DEFAULT now() + interval '30 minutes',
      accept_deadline timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
      status text NOT NULL, end_reason text, prep_extra_minutes integer NOT NULL DEFAULT 0,
      ready_at timestamptz, rider_id uuid REFERENCES public.riders(id),
      rider_name_snapshot text, rider_phone_snapshot text, assigned_at timestamptz,
      picked_up_at timestamptz, delivered_at timestamptz, cod_collected_mmk bigint NOT NULL DEFAULT 0,
      cod_note text, delivery_fail_reason text, failed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE public.order_items (
      id uuid PRIMARY KEY, order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
      shop_id uuid NOT NULL REFERENCES public.shops(id), menu_item_id uuid,
      item_name_snapshot text NOT NULL, option_snapshot text, unit_price_mmk bigint NOT NULL,
      quantity integer NOT NULL, line_note text NOT NULL DEFAULT '', line_total_mmk bigint GENERATED ALWAYS AS (unit_price_mmk * quantity) STORED
    );
    CREATE TABLE public.order_status_events (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, order_id uuid NOT NULL,
      status text NOT NULL, actor_user_id uuid, reason text
    );
  `);

  await pool.query(
    `INSERT INTO public.user_roles(user_id, role) VALUES
      ($1, 'customer'), ($2, 'customer'), ($3, 'shop_owner'), ($4, 'shop_owner'),
      ($5, 'rider'), ($6, 'rider')`,
    [ids.customerA, ids.customerB, ids.ownerA, ids.ownerB, ids.riderUserA, ids.riderUserB],
  );
  await pool.query("INSERT INTO public.wards(id, name) VALUES ($1, 'Test Ward')", [ids.ward]);
  await pool.query(
    `INSERT INTO public.shops(id, owner_user_id, name, phone, address, landmark) VALUES
      ($1, $2, 'Shop A', '09111111111', 'Address A', ''),
      ($3, $4, 'Shop B', '09222222222', 'Address B', '')`,
    [ids.shopA, ids.ownerA, ids.shopB, ids.ownerB],
  );
  await pool.query(
    `INSERT INTO public.riders(id, user_id, name, phone) VALUES
      ($1, $2, 'Rider A', '09333333333'), ($3, $4, 'Rider B', '09444444444')`,
    [ids.riderA, ids.riderUserA, ids.riderB, ids.riderUserB],
  );
  await pool.query(
    `INSERT INTO public.orders
      (id, code, shop_id, shop_name_snapshot, customer_user_id, customer_name, customer_phone,
       ward_id, ward_name_snapshot, delivery_address, payment_method, subtotal_mmk,
       delivery_fee_mmk, total_mmk, eta_minutes, status, rider_id)
     VALUES
      ($1, 'TENANT-A', $2, 'Shop A', $3, 'Customer A', '09111111111', $4, 'Ward', 'Address A', 'cod', 10000, 1000, 11000, 30, 'assigned', $5),
      ($6, 'TENANT-B', $7, 'Shop B', $8, 'Customer B', '09222222222', $4, 'Ward', 'Address B', 'cod', 20000, 1000, 21000, 40, 'accepted', $9)`,
    [ids.orderA, ids.shopA, ids.customerA, ids.ward, ids.riderA,
      ids.orderB, ids.shopB, ids.customerB, ids.riderB],
  );
  await pool.query(
    `INSERT INTO public.order_items(id, order_id, shop_id, item_name_snapshot, unit_price_mmk, quantity)
     VALUES ($1, $2, $3, 'Item A', 5000, 2), ($4, $5, $6, 'Item B', 10000, 2)`,
    [ids.itemA, ids.orderA, ids.shopA, ids.itemB, ids.orderB, ids.shopB],
  );
}

async function run() {
  await setup();

  // Customer A cannot read or cancel Customer B's order; the row remains unchanged.
  assert.equal((await orderCall(ids.customerA, "GET", `/v1/orders/${ids.orderB}`)).status, 404);
  assert.equal((await orderCall(ids.customerA, "POST", `/v1/orders/${ids.orderB}/cancel`, {})).status, 404);
  assert.equal((await pool.query("SELECT status FROM public.orders WHERE id = $1", [ids.orderB])).rows[0].status, "accepted");
  const customerList = await orderCall(ids.customerA, "GET", "/v1/orders");
  assert.deepEqual(customerList.body.orders.map((order) => order.id), [ids.orderA]);

  // Shop Owner A sees only Shop A orders and cannot transition Shop B's order.
  const ownerList = await orderCall(ids.ownerA, "GET", "/v1/shop/orders");
  assert.deepEqual(ownerList.body.orders.map((order) => order.id), [ids.orderA]);
  assert.equal((await orderCall(ids.ownerA, "GET", `/v1/shop/orders/${ids.orderB}`)).status, 404);
  assert.equal((await orderCall(ids.ownerA, "POST", `/v1/shop/orders/${ids.orderB}/ready`, {})).status, 404);
  assert.equal((await pool.query("SELECT status FROM public.orders WHERE id = $1", [ids.orderB])).rows[0].status, "accepted");

  // Rider A sees only assigned work and cannot read or pick up Rider B's order.
  const riderList = await riderCall(ids.riderUserA, "GET", "/v1/rider/orders");
  assert.deepEqual(riderList.body.orders.map((order) => order.id), [ids.orderA]);
  assert.equal((await riderCall(ids.riderUserA, "GET", `/v1/rider/orders/${ids.orderB}`)).status, 404);
  assert.equal((await riderCall(ids.riderUserA, "POST", `/v1/rider/orders/${ids.orderB}/pickup`, {})).status, 404);
  assert.equal((await pool.query("SELECT status FROM public.orders WHERE id = $1", [ids.orderB])).rows[0].status, "accepted");

  // Positive control: the assigned Rider can transition their own order.
  assert.equal((await riderCall(ids.riderUserA, "POST", `/v1/rider/orders/${ids.orderA}/pickup`, {})).status, 200);
  assert.equal((await pool.query("SELECT status FROM public.orders WHERE id = $1", [ids.orderA])).rows[0].status, "picked_up");

  console.log("Tenant PostgreSQL integration passed: customer, shop-owner, and rider cross-tenant read/write isolation.");
}

try {
  await run();
} finally {
  await pool.query(`DROP TABLE IF EXISTS public.order_status_events, public.order_items, public.orders,
    public.riders, public.shops, public.wards, public.user_roles CASCADE`);
  await pool.end();
}
