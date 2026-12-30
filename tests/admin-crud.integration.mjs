import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleAdmin } from "../backend/neon-function/admin.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "backend", "neon-function", "package.json"));
const { Pool } = require("pg");
const connectionString = process.env.SMH_TEST_DATABASE_URL;
if (!connectionString) throw new Error("SMH_TEST_DATABASE_URL is required");

// This test drops and recreates public tables, so fail closed unless the target
// is the dedicated local PostgreSQL service provisioned by GitHub Actions.
const testDatabaseUrl = new URL(connectionString);
if (
  !["localhost", "127.0.0.1", "::1"].includes(testDatabaseUrl.hostname)
  || testDatabaseUrl.pathname !== "/shwe_mong_hsat_test"
  || (testDatabaseUrl.port && testDatabaseUrl.port !== "5432")
) {
  throw new Error("Refusing destructive Admin integration test outside the dedicated local test database");
}

const pool = new Pool({ connectionString, max: 5, application_name: "smh-admin-postgres-crud-integration-test" });
const adminId = randomUUID();
const otherId = randomUUID();
const user = (id) => ({
  id,
  jwtClaims: {
    sub: id,
    iss: "https://auth.example.test",
    aud: "https://auth.example.test",
    exp: Math.floor(Date.now() / 1000) + 3600,
  },
});
const call = (method, pathname, body, id = adminId) => handleAdmin({
  pool,
  user: user(id),
  method,
  url: new URL(`https://api.example.test${pathname}`),
  body,
});

async function setup() {
  await pool.query(`
    DROP TABLE IF EXISTS public.shops, public.shop_categories, public.wards, public.user_roles CASCADE;
    CREATE TABLE public.user_roles (
      user_id uuid NOT NULL,
      role text NOT NULL CHECK (role IN ('customer','shop_owner','rider','admin')),
      PRIMARY KEY (user_id, role)
    );
    CREATE TABLE public.wards (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL UNIQUE,
      delivery_fee_mmk bigint NOT NULL CHECK (delivery_fee_mmk >= 0),
      delivery_minutes integer NOT NULL CHECK (delivery_minutes >= 0),
      sort_order integer NOT NULL DEFAULT 0,
      is_active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE public.shop_categories (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL UNIQUE,
      icon text NOT NULL DEFAULT '',
      color text NOT NULL DEFAULT '',
      photo_url text,
      sort_order integer NOT NULL DEFAULT 0,
      is_active boolean NOT NULL DEFAULT true,
      is_visible boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE public.shops (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_user_id uuid NOT NULL,
      ward_id uuid NOT NULL REFERENCES public.wards(id) ON DELETE RESTRICT,
      category_id uuid REFERENCES public.shop_categories(id) ON DELETE SET NULL,
      name text NOT NULL,
      description text NOT NULL DEFAULT '',
      phone text,
      address text,
      landmark text,
      prep_minutes integer NOT NULL DEFAULT 0,
      min_order_mmk bigint NOT NULL DEFAULT 0,
      is_open boolean NOT NULL DEFAULT false,
      is_suspended boolean NOT NULL DEFAULT false,
      suspend_reason text,
      approval_status text NOT NULL DEFAULT 'pending'
        CHECK (approval_status IN ('pending','approved','rejected')),
      rejection_reason text,
      applied_at timestamptz NOT NULL DEFAULT now(),
      reviewed_at timestamptz,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  await pool.query("INSERT INTO public.user_roles(user_id, role) VALUES ($1, 'admin'), ($2, 'customer')", [adminId, otherId]);
}

async function run() {
  await setup();

  // Ward CRUD is executed by the real handler against PostgreSQL constraints.
  const wardCreate = await call("POST", "/v1/admin/wards", {
    name: "Integration Ward",
    deliveryFeeMmk: 1250,
    deliveryMinutes: 25,
  });
  assert.equal(wardCreate.status, 201);
  const wardId = wardCreate.body.ward.id;
  assert.equal(wardCreate.body.ward.deliveryFeeMmk, 1250);

  const wardPatch = await call("PATCH", `/v1/admin/wards/${wardId}`, {
    deliveryFeeMmk: 1750,
    isActive: false,
  });
  assert.equal(wardPatch.status, 200);
  assert.equal(wardPatch.body.ward.deliveryFeeMmk, 1750);
  assert.equal(wardPatch.body.ward.isActive, false);
  assert.equal((await call("PATCH", `/v1/admin/wards/${wardId}`, { deliveryFeeMmk: -1 })).status, 400);

  // Category CRUD and the real ON DELETE SET NULL relationship.
  const categoryCreate = await call("POST", "/v1/admin/categories", {
    name: "Integration Category",
    icon: "food",
    color: "teal",
    isVisible: false,
  });
  assert.equal(categoryCreate.status, 201);
  const categoryId = categoryCreate.body.category.id;
  assert.equal(categoryCreate.body.category.isVisible, false);

  const categoryPatch = await call("PATCH", `/v1/admin/categories/${categoryId}`, {
    isVisible: true,
    photoUrl: "https://images.example.test/category.jpg",
  });
  assert.equal(categoryPatch.status, 200);
  assert.equal(categoryPatch.body.category.isVisible, true);

  const shopInsert = await pool.query(
    `INSERT INTO public.shops(owner_user_id, ward_id, category_id, name)
     VALUES ($1, $2, $3, 'Integration Shop') RETURNING id`,
    [otherId, wardId, categoryId],
  );
  const shopId = shopInsert.rows[0].id;

  // A ward with a shop must be protected by the handler's guard.
  assert.equal((await call("DELETE", `/v1/admin/wards/${wardId}`)).status, 409);

  // Category deletion is intentionally safe: shops retain their row and lose
  // only the optional category reference through the schema's FK action.
  assert.equal((await call("DELETE", `/v1/admin/categories/${categoryId}`)).status, 200);
  const categoryLink = await pool.query("SELECT category_id FROM public.shops WHERE id = $1", [shopId]);
  assert.equal(categoryLink.rows[0].category_id, null);

  // Exercise the real shop approval state machine and reason validation.
  assert.equal((await call("POST", `/v1/admin/shops/${shopId}/approve`, {})).status, 200);
  assert.equal((await call("POST", `/v1/admin/shops/${shopId}/suspend`, {})).status, 400);
  assert.equal((await call("POST", `/v1/admin/shops/${shopId}/suspend`, { reason: "Integration test" })).status, 200);
  assert.equal((await call("POST", `/v1/admin/shops/${shopId}/reactivate`, {})).status, 200);
  assert.equal((await call("POST", `/v1/admin/shops/${shopId}/approve`, {})).status, 409);

  const secondShop = await pool.query(
    `INSERT INTO public.shops(owner_user_id, ward_id, name)
     VALUES ($1, $2, 'Reject Integration Shop') RETURNING id`,
    [otherId, wardId],
  );
  assert.equal((await call("POST", `/v1/admin/shops/${secondShop.rows[0].id}/reject`, { reason: "Missing documents" })).status, 200);
  assert.equal((await call("POST", `/v1/admin/shops/${secondShop.rows[0].id}/approve`, {})).status, 409);

  // The actual FK remains the final race-safe guard if a shop is attached
  // between the count check and DELETE.
  await pool.query("DELETE FROM public.shops WHERE id IN ($1, $2)", [shopId, secondShop.rows[0].id]);
  assert.equal((await call("DELETE", `/v1/admin/wards/${wardId}`)).status, 200);

  // Role gate is exercised with a real non-admin role row.
  assert.equal((await call("GET", "/v1/admin/wards", undefined, otherId)).status, 403);
  assert.equal((await handleAdmin({
    pool,
    user: null,
    method: "GET",
    url: new URL("https://api.example.test/v1/admin/wards"),
  })).status, 401);

  // Database-level unique/check constraints are part of the production schema contract.
  await assert.rejects(
    pool.query("INSERT INTO public.wards(name, delivery_fee_mmk, delivery_minutes) VALUES ('Invalid Fee', -1, 10)"),
    (error) => error.code === "23514",
  );

  console.log("Admin PostgreSQL integration passed: ward/category CRUD, FK behavior, shop approval transitions, and role gates.");
}

try {
  await run();
} finally {
  await pool.query("DROP TABLE IF EXISTS public.shops, public.shop_categories, public.wards, public.user_roles CASCADE");
  await pool.end();
}
