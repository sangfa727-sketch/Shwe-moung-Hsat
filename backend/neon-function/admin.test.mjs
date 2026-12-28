import { describe, expect, it, vi } from "vitest";
import { handleAdmin } from "./admin.mjs";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const OTHER = "99999999-9999-4999-8999-999999999999";
const SHOP = "44444444-4444-4444-8444-444444444444";
const WARD = "55555555-5555-4555-8555-555555555555";
const CAT = "66666666-6666-4666-8666-666666666666";
const RIDER = "33333333-3333-4333-8333-333333333333";
const ORDER = "77777777-7777-4777-8777-777777777777";
const ITEM = "88888888-8888-4888-8888-888888888888";
const user = (id) => ({ id, jwtClaims: { sub: id, iss: "https://auth.example.test", aud: "https://auth.example.test", exp: Math.floor(Date.now() / 1000) + 3600 } });
const url = (p) => new URL(`https://api.example.test${p}`);
const shopRow = (over = {}) => ({
  id: SHOP, owner_user_id: OTHER, ward_id: WARD, category_id: CAT, name: "ဆိုင်",
  description: "", phone: "09111111111", address: "", landmark: "", prep_minutes: 15,
  min_order_mmk: "0", is_open: true, is_suspended: false, suspend_reason: null,
  approval_status: "pending", rejection_reason: null, applied_at: null, reviewed_at: null, ...over,
});
const wardRow = (over = {}) => ({ id: WARD, name: "ရပ်ကွက် ၁", delivery_fee_mmk: "1000", delivery_minutes: 20, sort_order: 0, is_active: true, ...over });
const catRow = (over = {}) => ({ id: CAT, name: "အစားအစာ", icon: "", color: "", photo_url: null, sort_order: 0, is_active: true, is_visible: true, ...over });

function makePool({ role = "admin", updateRows = null, wardShops = 0, commission = null, adminOrders = null, adminItems = null } = {}) {
  const seen = [];
  const client = { query: vi.fn(async (sql, args) => {
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql) || sql.includes("set_config")) return { rows: [], rowCount: 0 };
    seen.push([sql, args]);
    if (sql.includes("FROM public.user_roles")) return role === "admin" ? { rows: [{ role }], rowCount: 1 } : { rows: [], rowCount: 0 };
    if (sql.includes("FROM public.orders o") && sql.includes("JOIN public.shops s")) return { rows: adminOrders ?? [{
      id: ORDER, code: "BB-ORDER-1", shop_id: SHOP, shop_name_snapshot: "ဆိုင်",
      customer_name: "Customer", customer_phone: "09123456789", ward_id: WARD,
      ward_name_snapshot: "ရပ်ကွက် ၁", delivery_address: "လမ်းမ", landmark: "",
      customer_note: "", payment_method: "cod", subtotal_mmk: "9000",
      delivery_fee_mmk: "1000", total_mmk: "10000", eta_minutes: 30,
      placed_at: "2026-12-27T10:00:00.000Z", eta_deadline: "2026-12-27T10:30:00.000Z",
      accept_deadline: "2026-12-27T10:10:00.000Z", status: "assigned",
      end_reason: null, prep_extra_minutes: 0, ready_at: "2026-12-27T10:05:00.000Z",
      rider_id: RIDER, rider_name_snapshot: "Rider", rider_phone_snapshot: "09222222222",
      assigned_at: "2026-12-27T10:06:00.000Z", picked_up_at: null, delivered_at: null,
      cod_collected_mmk: null, cod_note: null, delivery_fail_reason: null, failed_at: null,
      shop_phone: "09333333333", shop_address: "Shop street", shop_landmark: "Market",
    }], rowCount: 1 };
    if (sql.includes("FROM public.order_items WHERE order_id = ANY")) return { rows: adminItems ?? [{
      order_id: ORDER, id: ITEM, menu_item_id: CAT, item_name_snapshot: "ထမင်း",
      option_snapshot: "အကြီး", unit_price_mmk: "4500", quantity: 2,
      line_note: "", line_total_mmk: "9000",
    }], rowCount: 1 };
    if (sql.startsWith("UPDATE public.shops")) return updateRows ?? { rows: [shopRow()], rowCount: 1 };
    if (sql.includes("FROM public.shops") && sql.includes("approval_status = $1")) return { rows: [shopRow()], rowCount: 1 };
    if (sql.includes("count(*)::int AS n FROM public.shops")) return { rows: [{ n: wardShops }], rowCount: 1 };
    if (sql.includes("SELECT id FROM public.shops")) return { rows: [{ id: SHOP }], rowCount: 1 };
    if (sql.includes("INTO public.wards") || sql.startsWith("UPDATE public.wards")) return { rows: [wardRow()], rowCount: 1 };
    if (sql.includes("FROM public.wards")) return { rows: [wardRow()], rowCount: 1 };
    if (sql.startsWith("DELETE FROM public.wards")) return { rows: [{ id: WARD }], rowCount: 1 };
    if (sql.includes("INTO public.shop_categories") || sql.startsWith("UPDATE public.shop_categories")) return { rows: [catRow({ is_visible: args.includes(false) ? false : true })], rowCount: 1 };
    if (sql.includes("FROM public.shop_categories")) return { rows: [catRow()], rowCount: 1 };
    if (sql.startsWith("DELETE FROM public.shop_categories")) return { rows: [{ id: CAT }], rowCount: 1 };
    if (sql.includes("FROM public.app_settings")) return { rows: [{ commission_percent: commission }], rowCount: 1 };
    if (sql.includes("GROUP BY o.shop_id")) return { rows: [{ entity_id: SHOP, name: "ဆိုင်", delivered: 2, subtotal: "20000", delivery_fees: "2000", cod: "12000", kbzpay: "10000", wave: null, paid: false }], rowCount: 1 };
    if (sql.includes("GROUP BY o.rider_id")) return { rows: [{ entity_id: RIDER, name: "Rider", delivered: 2, subtotal: "20000", delivery_fees: "2000", cod: "12000", paid: true }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  }), release: vi.fn() };
  return { pool: { connect: vi.fn(async () => client) }, seen, client };
}
const call = (pool, method, path, body, id = ADMIN) => handleAdmin({ pool, user: user(id), method, url: url(path), body });

describe("category image upload transaction boundary", () => {
  it("releases the authenticated DB transaction before starting remote storage I/O", async () => {
    const { pool, client } = makePool();
    const uploadImage = vi.fn(async () => {
      expect(client.release).toHaveBeenCalledOnce();
      return {
        photoUrl: "https://storage.example.test/smh-category-images/categories/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png",
        objectKey: "categories/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png",
        sizeBytes: 128,
      };
    });
    const res = await handleAdmin({
      pool, user: user(ADMIN), method: "PUT", url: url("/v1/admin/categories/images"),
      imageBytes: Buffer.from("png"), imageContentType: "image/png", uploadImage,
    });
    expect(res).toMatchObject({ status: 201, body: { sizeBytes: 128 } });
    expect(uploadImage).toHaveBeenCalledOnce();
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("does not start storage I/O for a non-admin account", async () => {
    const { pool } = makePool({ role: "customer" });
    const uploadImage = vi.fn();
    const res = await handleAdmin({
      pool, user: user(OTHER), method: "PUT", url: url("/v1/admin/categories/images"),
      imageBytes: Buffer.from("png"), imageContentType: "image/png", uploadImage,
    });
    expect(res.status).toBe(403);
    expect(uploadImage).not.toHaveBeenCalled();
  });
});

describe("admin order listing", () => {
  it("returns server-owned order and item snapshots with bounded pagination", async () => {
    const { pool, seen } = makePool();
    const res = await call(pool, "GET", "/v1/admin/orders?status=assigned&limit=25&offset=5");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      limit: 25, offset: 5,
      orders: [{
        id: ORDER, status: "assigned", riderId: RIDER,
        shopPhone: "09333333333",
        items: [{ id: ITEM, name: "ထမင်း", quantity: 2, unitPriceMmk: 4500 }],
      }],
    });
    expect(seen.find(([sql]) => sql.includes("FROM public.orders o") && sql.includes("JOIN public.shops s"))[1])
      .toEqual(["assigned", 25, 5]);
    expect(seen.some(([sql]) => sql.includes("FROM public.order_items WHERE order_id = ANY"))).toBe(true);
  });

  it("validates status/pagination and enforces the Admin role", async () => {
    expect((await call(makePool().pool, "GET", "/v1/admin/orders?status=unknown")).status).toBe(400);
    expect((await call(makePool().pool, "GET", "/v1/admin/orders?limit=101")).status).toBe(400);
    expect((await call(makePool({ role: "customer" }).pool, "GET", "/v1/admin/orders", undefined, OTHER)).status).toBe(403);
    expect((await handleAdmin({ pool: makePool().pool, user: null, method: "GET", url: url("/v1/admin/orders") })).status).toBe(401);
  });

  it("does not issue an item query for an empty order page", async () => {
    const { pool, seen } = makePool({ adminOrders: [] });
    const res = await call(pool, "GET", "/v1/admin/orders");
    expect(res).toMatchObject({ status: 200, body: { orders: [], limit: 100, offset: 0 } });
    expect(seen.some(([sql]) => sql.includes("FROM public.order_items WHERE order_id = ANY"))).toBe(false);
  });
});

describe("admin shop approval", () => {
  it("queue defaults pending; approve/reject/suspend/reactivate guards", async () => {
    const { pool, seen } = makePool();
    const q = await call(pool, "GET", "/v1/admin/shops");
    expect(q.status).toBe(200); expect(q.body.shops[0].approvalStatus).toBe("pending");
    expect(seen.find(([s]) => s.includes("approval_status = $1"))[1][0]).toBe("pending");
    expect((await call(pool, "POST", `/v1/admin/shops/${SHOP}/approve`, {})).status).toBe(200);
    expect((await call(pool, "POST", `/v1/admin/shops/${SHOP}/reject`, {})).status).toBe(400);
    expect((await call(pool, "POST", `/v1/admin/shops/${SHOP}/reject`, { reason: "စာရွက်မစုံ" })).status).toBe(200);
    expect((await call(pool, "POST", `/v1/admin/shops/${SHOP}/suspend`, {})).status).toBe(400);
    expect((await call(pool, "POST", `/v1/admin/shops/${SHOP}/suspend`, { reason: "တိုင်ကြားမှု" })).status).toBe(200);
    expect((await call(pool, "POST", `/v1/admin/shops/${SHOP}/reactivate`, {})).status).toBe(200);
    const upd = seen.filter(([s]) => s.startsWith("UPDATE public.shops"));
    expect(upd[0][0]).toContain("approval_status = 'pending'");
  });
  it("invalid transition 409; non-admin 403; unauthenticated 401", async () => {
    const { pool } = makePool({ updateRows: { rows: [], rowCount: 0 } });
    expect((await call(pool, "POST", `/v1/admin/shops/${SHOP}/approve`, {})).status).toBe(409);
    expect((await call(makePool({ role: "customer" }).pool, "GET", "/v1/admin/shops", undefined, OTHER)).status).toBe(403);
    expect((await call(makePool({ role: "shop_owner" }).pool, "POST", `/v1/admin/shops/${SHOP}/approve`, {}, OTHER)).status).toBe(403);
    expect((await handleAdmin({ pool, user: null, method: "GET", url: url("/v1/admin/shops") })).status).toBe(401);
  });
});

describe("ward/category CRUD", () => {
  it("ward create/patch/delete with shop guard", async () => {
    const { pool } = makePool();
    expect((await call(pool, "POST", "/v1/admin/wards", { name: "ရပ်ကွက် ၂", deliveryFeeMmk: 1500, deliveryMinutes: 25 })).status).toBe(201);
    expect((await call(pool, "POST", "/v1/admin/wards", { name: "", deliveryFeeMmk: -1, deliveryMinutes: 25 })).status).toBe(400);
    expect((await call(pool, "PATCH", `/v1/admin/wards/${WARD}`, { deliveryFeeMmk: 2000 })).status).toBe(200);
    expect((await call(pool, "DELETE", `/v1/admin/wards/${WARD}`)).status).toBe(200);
    expect((await call(makePool({ wardShops: 3 }).pool, "DELETE", `/v1/admin/wards/${WARD}`)).status).toBe(409);
  });
  it("accepts only visual-picker icon and color keys for category writes", async () => {
    const { pool } = makePool();
    const validIcons = [
      "plate", "rice", "noodle", "grill", "tea", "dessert", "drink", "bowl",
      "coffee", "pizza", "burger", "sushi", "salad", "bakery", "fruit", "seafood",
      "chicken", "soup", "curry", "sandwich", "icecream", "hotpot", "egg", "juice",
    ];
    const validColors = ["turmeric", "cream", "mint", "peach", "leaf", "rose", "sky", "sand"];
    for (const icon of validIcons) {
      expect((await call(pool, "POST", "/v1/admin/categories", { name: `Icon ${icon}`, icon })).status).toBe(201);
    }
    for (const color of validColors) {
      expect((await call(pool, "POST", "/v1/admin/categories", { name: `Color ${color}`, color })).status).toBe(201);
    }
    expect((await call(pool, "POST", "/v1/admin/categories", { name: "Invalid icon", icon: "script-tag" })).status).toBe(400);
    expect((await call(pool, "POST", "/v1/admin/categories", { name: "Invalid color", color: "neon" })).status).toBe(400);
    expect((await call(pool, "PATCH", `/v1/admin/categories/${CAT}`, { icon: "unknown" })).status).toBe(400);
    expect((await call(pool, "PATCH", `/v1/admin/categories/${CAT}`, { color: "unknown" })).status).toBe(400);
  });
  it("category hide/show via isVisible", async () => {
    const { pool, seen } = makePool();
    const created = await call(pool, "POST", "/v1/admin/categories", { name: "Electronic", isVisible: false });
    expect(created.status).toBe(201); expect(created.body.category.isVisible).toBe(false);
    const patched = await call(pool, "PATCH", `/v1/admin/categories/${CAT}`, { isVisible: true });
    expect(patched.status).toBe(200);
    expect(seen.some(([s]) => s.includes("is_visible"))).toBe(true);
    expect((await call(pool, "DELETE", `/v1/admin/categories/${CAT}`)).status).toBe(200);
  });
});

describe("settlement", () => {
  it("separate fees, payment split, commission null when unset, paid marks", async () => {
    const { pool, seen } = makePool();
    const res = await call(pool, "GET", "/v1/admin/settlement?date=2026-12-27");
    expect(res.status).toBe(200);
    expect(res.body.commissionPercent).toBeNull();
    expect(res.body.shops[0]).toMatchObject({ subtotalMmk: 20000, deliveryFeesMmk: 2000, codMmk: 12000, kbzpayMmk: 10000, waveMmk: 0, commissionMmk: null, paid: false });
    expect(res.body.riders[0]).toMatchObject({ codCollectedMmk: 12000, deliveryFeesMmk: 2000, paid: true });
    expect(seen.some(([s]) => s.includes("Asia/Yangon"))).toBe(true);
    expect((await call(pool, "GET", "/v1/admin/settlement?date=27-12-2026")).status).toBe(400);
    expect((await call(pool, "POST", "/v1/admin/settlement/marks", { date: "2026-12-27", entityKind: "shop", entityId: SHOP, paid: true })).status).toBe(200);
    expect((await call(pool, "POST", "/v1/admin/settlement/marks", { date: "2026-12-27", entityKind: "shop", entityId: SHOP, paid: false })).status).toBe(200);
    expect((await call(pool, "POST", "/v1/admin/settlement/marks", { date: "2026-12-27", entityKind: "x", entityId: SHOP, paid: true })).status).toBe(400);
  });
  it("commission calculated on subtotal only when set", async () => {
    const res = await call(makePool({ commission: "10.00" }).pool, "GET", "/v1/admin/settlement?date=2026-12-27");
    expect(res.body.shops[0].commissionPercent).toBe(10);
    expect(res.body.shops[0].commissionMmk).toBe(2000);
  });
});
