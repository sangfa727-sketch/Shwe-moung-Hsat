import { describe, expect, it, vi } from "vitest";
import { handleOrders, isEffectivelyOpen } from "./orders.mjs";

const CUST = "11111111-1111-4111-8111-111111111111";
const CUST_B = "99999999-9999-4999-8999-999999999999";
const OWNER = "22222222-2222-4222-8222-222222222222";
const SHOP = "33333333-3333-4333-8333-333333333333";
const WARD = "44444444-4444-4444-8444-444444444444";
const ITEM = "55555555-5555-4555-8555-555555555555";
const ORDER = "66666666-6666-4666-8666-666666666666";
const IDEM = "77777777-7777-4777-8777-777777777777";

const user = (id) => ({ id, jwtClaims: { sub: id, iss: "https://auth.example.test", aud: "https://auth.example.test", exp: Math.floor(Date.now() / 1000) + 3600 } });
function poolWith(handler) {
  const client = { query: vi.fn(async (sql, args) => {
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql) || sql.includes("set_config")) return { rows: [], rowCount: 0 };
    return handler(sql, args);
  }), release: vi.fn() };
  return { connect: vi.fn(async () => client), client };
}
const url = (p) => new URL(`https://api.example.test${p}`);
const orderRow = (over = {}) => ({
  id: ORDER, code: "BB-TEST", shop_id: SHOP, shop_name_snapshot: "ဆိုင်",
  customer_name: "A", customer_phone: "09123456789", ward_id: WARD,
  ward_name_snapshot: "ရပ်ကွက်", delivery_address: "၁၂၃", landmark: "",
  customer_note: "", payment_method: "cod", subtotal_mmk: "11000",
  delivery_fee_mmk: "1000", total_mmk: "12000", eta_minutes: 35,
  placed_at: "2026-12-27T00:00:00Z", eta_deadline: "2026-12-27T00:35:00Z",
  accept_deadline: "2026-12-27T00:10:00Z", status: "pending", end_reason: null,
  prep_extra_minutes: 0, ready_at: null, ...over,
});
const shopRow = (over = {}) => ({
  id: SHOP, name: "ဆိုင်", prep_minutes: 15, min_order_mmk: "5000", is_open: true,
  open_time: null, close_time: null, closed_days: [], is_suspended: false,
  approval_status: "approved", ...over,
});
const createBody = (over = {}) => ({
  shopId: SHOP, wardId: WARD, idempotencyKey: IDEM, customerName: "A",
  customerPhone: "09123456789", deliveryAddress: "၁၂၃", paymentMethod: "cod",
  items: [{ menuItemId: ITEM, quantity: 2, option: "အစပ်", priceMmk: 1, unitPrice: 1 }],
  subtotalMmk: 1, totalMmk: 1, deliveryFeeMmk: 0, ...over,
});
function createPool(over = {}) {
  const seen = [];
  const pool = poolWith(async (sql, args) => {
    seen.push([sql, args]);
    if (sql.includes("FROM public.user_roles")) return { rows: [{ role: "customer" }], rowCount: 1 };
    if (sql.includes("idempotency_key =")) return { rows: [], rowCount: 0 };
    if (sql.includes("FROM public.shops WHERE id")) return { rows: [shopRow(over.shop)], rowCount: 1 };
    if (sql.includes("FROM public.wards")) return { rows: [{ id: WARD, name: "ရပ်ကွက်", delivery_fee_mmk: "1000", delivery_minutes: 20 }], rowCount: 1 };
    if (sql.includes("FROM public.menu_items")) return { rows: [{ id: ITEM, name: "ခေါက်ဆွဲ", price_mmk: "5000", is_available: true, is_archived: false, options: ["အစပ်"], option_prices: { "အစပ်": 500 }, ...over.item }], rowCount: 1 };
    if (sql.includes("FROM public.app_settings")) return { rows: [{ accept_timeout_minutes: 10 }], rowCount: 1 };
    if (sql.includes("INSERT INTO public.orders")) return { rows: [orderRow()], rowCount: 1 };
    if (sql.includes("INSERT INTO public.order_items")) return { rows: [{ id: ITEM, menu_item_id: ITEM, item_name_snapshot: "ခေါက်ဆွဲ", option_snapshot: "အစပ်", unit_price_mmk: args[5], quantity: args[6], line_note: "", line_total_mmk: String(args[5] * args[6]) }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  });
  return { pool, seen };
}
const post = (pool, body = createBody(), id = CUST) =>
  handleOrders({ pool, user: user(id), method: "POST", url: url("/v1/orders"), body });

describe("order creation", () => {
  it("computes prices server-side, ignoring client price tampering", async () => {
    const { pool, seen } = createPool();
    const res = await post(pool);
    expect(res.status).toBe(201);
    const insert = seen.find(([sql]) => sql.includes("INSERT INTO public.orders"));
    // subtotal (5000+500)*2=11000, fee 1000, total 12000, eta 15+20=35
    expect(insert[1].slice(13, 18)).toEqual([11000, 1000, 12000, 35, 10]);
    expect(res.body.order.items[0].unitPriceMmk).toBe(5500);
  });
  it("rejects sold-out, closed, suspended, unapproved and below-minimum", async () => {
    expect((await post(createPool({ item: { is_available: false } }).pool)).status).toBe(409);
    expect((await post(createPool({ shop: { is_open: false } }).pool)).status).toBe(409);
    expect((await post(createPool({ shop: { is_suspended: true } }).pool)).status).toBe(404);
    expect((await post(createPool({ shop: { approval_status: "pending" } }).pool)).status).toBe(404);
    expect((await post(createPool({ shop: { min_order_mmk: "99999" } }).pool)).status).toBe(400);
    expect((await post(createPool().pool, createBody({ items: [{ menuItemId: ITEM, quantity: 1, option: "nope" }] }))).status).toBe(400);
  });
  it("rejects unauthenticated and non-customer roles", async () => {
    const { pool } = createPool();
    expect((await handleOrders({ pool, user: null, method: "POST", url: url("/v1/orders"), body: createBody() })).status).toBe(401);
    const ownerPool = poolWith(async () => ({ rows: [], rowCount: 0 }));
    expect((await post(ownerPool, createBody(), OWNER)).status).toBe(403);
  });
});

describe("customer order access", () => {
  it("other customer get/cancel is scoped and 404", async () => {
    const pool = poolWith(async (sql, args) => {
      if (sql.includes("user_roles")) return { rows: [{ role: "customer" }], rowCount: 1 };
      expect(sql).toContain("customer_user_id = $1::uuid");
      expect(args[0]).toBe(CUST_B);
      return { rows: [], rowCount: 0 };
    });
    expect((await handleOrders({ pool, user: user(CUST_B), method: "GET", url: url(`/v1/orders/${ORDER}`) })).status).toBe(404);
    expect((await handleOrders({ pool, user: user(CUST_B), method: "POST", url: url(`/v1/orders/${ORDER}/cancel`), body: {} })).status).toBe(404);
  });
  it("lists only the caller's orders with item snapshots included", async () => {
    const pool = poolWith(async (sql, args) => {
      if (sql.includes("user_roles")) return { rows: [{ role: "customer" }], rowCount: 1 };
      if (sql.includes("FROM public.orders")) {
        expect(args[0]).toBe(CUST);
        return { rows: [orderRow()], rowCount: 1 };
      }
      if (sql.includes("FROM public.order_items WHERE order_id = ANY")) {
        expect(args[0]).toEqual([ORDER]);
        return { rows: [{
          order_id: ORDER, id: ITEM, menu_item_id: ITEM, item_name_snapshot: "ခေါက်ဆွဲ",
          option_snapshot: "အစပ်", unit_price_mmk: "5500", quantity: 2,
          line_note: "", line_total_mmk: "11000",
        }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const res = await handleOrders({ pool, user: user(CUST), method: "GET", url: url("/v1/orders?limit=50&offset=0") });
    expect(res).toMatchObject({
      status: 200,
      body: { orders: [{ id: ORDER, items: [{ menuItemId: ITEM, quantity: 2, unitPriceMmk: 5500 }] }] },
    });
  });
  it("cancel non-pending own order is 409", async () => {
    const pool = poolWith(async (sql) => {
      if (sql.includes("user_roles")) return { rows: [{ role: "customer" }], rowCount: 1 };
      if (sql.startsWith("UPDATE")) return { rows: [], rowCount: 0 };
      return { rows: [{ id: ORDER }], rowCount: 1 };
    });
    const res = await handleOrders({ pool, user: user(CUST), method: "POST", url: url(`/v1/orders/${ORDER}/cancel`), body: {} });
    expect(res.status).toBe(409);
  });
});

describe("shop owner transitions", () => {
  function ownerPool(updateRows) {
    return poolWith(async (sql, args) => {
      if (sql.includes("user_roles")) return { rows: [{ role: "shop_owner" }], rowCount: 1 };
      if (sql.startsWith("UPDATE")) {
        expect(sql).toContain("owner_user_id = $1::uuid");
        expect(args[0]).toBe(OWNER);
        return updateRows;
      }
      return { rows: [], rowCount: 0 };
    });
  }
  it("accept with prep adjust passes guarded transition", async () => {
    const pool = ownerPool({ rows: [orderRow({ status: "accepted", prep_extra_minutes: 10 })], rowCount: 1 });
    const res = await handleOrders({ pool, user: user(OWNER), method: "POST", url: url(`/v1/shop/orders/${ORDER}/accept`), body: { prepExtraMinutes: 10 } });
    expect(res).toMatchObject({ status: 200, body: { order: { status: "accepted" } } });
    const bad = await handleOrders({ pool, user: user(OWNER), method: "POST", url: url(`/v1/shop/orders/${ORDER}/accept`), body: { prepExtraMinutes: 7 } });
    expect(bad.status).toBe(400);
  });
  it("invalid transition 409, other owner 404, reject needs reason", async () => {
    const pool = poolWith(async (sql) => {
      if (sql.includes("user_roles")) return { rows: [{ role: "shop_owner" }], rowCount: 1 };
      if (sql.startsWith("UPDATE")) return { rows: [], rowCount: 0 };
      return { rows: [{ id: ORDER }], rowCount: 1 };
    });
    expect((await handleOrders({ pool, user: user(OWNER), method: "POST", url: url(`/v1/shop/orders/${ORDER}/ready`), body: {} })).status).toBe(409);
    expect((await handleOrders({ pool, user: user(OWNER), method: "POST", url: url(`/v1/shop/orders/${ORDER}/reject`), body: {} })).status).toBe(400);
    const other = poolWith(async (sql) => sql.includes("user_roles")
      ? { rows: [{ role: "shop_owner" }], rowCount: 1 } : { rows: [], rowCount: 0 });
    expect((await handleOrders({ pool: other, user: user(CUST_B), method: "POST", url: url(`/v1/shop/orders/${ORDER}/accept`), body: {} })).status).toBe(404);
  });
  it("lists only the owner's shop orders with item snapshots", async () => {
    const pool = poolWith(async (sql, args) => {
      if (sql.includes("user_roles")) return { rows: [{ role: "shop_owner" }], rowCount: 1 };
      if (sql.includes("FROM public.orders")) {
        expect(sql).toContain("owner_user_id = $1::uuid");
        expect(args[0]).toBe(OWNER);
        return { rows: [orderRow()], rowCount: 1 };
      }
      if (sql.includes("FROM public.order_items WHERE order_id = ANY")) {
        expect(args[0]).toEqual([ORDER]);
        return { rows: [{
          order_id: ORDER, id: ITEM, menu_item_id: ITEM, item_name_snapshot: "ခေါက်ဆွဲ",
          option_snapshot: "အစပ်", unit_price_mmk: "5500", quantity: 2,
          line_note: "", line_total_mmk: "11000",
        }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const res = await handleOrders({ pool, user: user(OWNER), method: "GET", url: url("/v1/shop/orders?limit=100&offset=0") });
    expect(res).toMatchObject({
      status: 200,
      body: { orders: [{ id: ORDER, items: [{ menuItemId: ITEM, quantity: 2, unitPriceMmk: 5500 }] }] },
    });
  });
  it("customer role cannot use shop routes", async () => {
    const pool = poolWith(async () => ({ rows: [], rowCount: 0 }));
    expect((await handleOrders({ pool, user: user(CUST), method: "GET", url: url("/v1/shop/orders") })).status).toBe(403);
  });
});

describe("effective open", () => {
  it("closed day and overnight hours", () => {
    // 2026-12-27 is Sunday in Yangon at 01:00 (+06:30 => Dec 26 18:30 UTC)
    const now = new Date("2026-12-26T18:30:00Z");
    expect(isEffectivelyOpen(shopRow({ closed_days: [0] }), now)).toBe(false);
    expect(isEffectivelyOpen(shopRow({ open_time: "18:00:00", close_time: "02:00:00" }), now)).toBe(true);
    expect(isEffectivelyOpen(shopRow({ open_time: "09:00:00", close_time: "17:00:00" }), now)).toBe(false);
  });
});
