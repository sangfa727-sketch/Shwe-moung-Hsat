import { describe, expect, it, vi } from "vitest";
import { handleRider } from "./rider.mjs";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const RIDER_USER = "22222222-2222-4222-8222-222222222222";
const OTHER_USER = "99999999-9999-4999-8999-999999999999";
const RIDER = "33333333-3333-4333-8333-333333333333";
const ORDER = "66666666-6666-4666-8666-666666666666";
const SHOP = "44444444-4444-4444-8444-444444444444";
const WARD = "55555555-5555-4555-8555-555555555555";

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
  shop_phone: "09111111111", shop_address: "ဆိုင် လိပ်စာ", shop_landmark: "",
  customer_name: "A", customer_phone: "09123456789", ward_id: WARD,
  ward_name_snapshot: "ရပ်ကွက်", delivery_address: "၁၂၃", landmark: "",
  customer_note: "", payment_method: "cod", subtotal_mmk: "11000",
  delivery_fee_mmk: "1000", total_mmk: "12000", eta_minutes: 35,
  placed_at: "2026-12-27T00:00:00Z", eta_deadline: "2026-12-27T00:35:00Z",
  status: "assigned", rider_id: RIDER, rider_name_snapshot: "Rider",
  rider_phone_snapshot: "09222222222", assigned_at: null, ready_at: null,
  picked_up_at: null, delivered_at: null, cod_collected_mmk: "0",
  cod_note: null, delivery_fail_reason: null, failed_at: null, ...over,
});
const riderRow = (over = {}) => ({
  id: RIDER, name: "Rider", phone: "09222222222", vehicle_note: "bike",
  is_active: true, is_online: true, ...over,
});

// role: which role user_roles returns (null = none). updateRows for UPDATE orders.
function makePool({ role = "admin", rider = riderRow(), updateRows = { rows: [{ id: ORDER }], rowCount: 1 }, ownOrder = true } = {}) {
  const seen = [];
  const pool = poolWith(async (sql, args) => {
    seen.push([sql, args]);
    if (sql.includes("FROM public.user_roles")) {
      return args[1] === role ? { rows: [{ role }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }
    if (sql.includes("FROM public.riders WHERE user_id")) return { rows: [rider], rowCount: 1 };
    if (sql.includes("FROM public.riders WHERE id")) return { rows: [rider], rowCount: 1 };
    if (sql.includes("FROM public.riders ORDER BY")) return { rows: [rider], rowCount: 1 };
    if (sql.startsWith("UPDATE public.riders")) return { rows: [{ ...rider, is_online: args[1] }], rowCount: 1 };
    if (sql.includes("SELECT payment_method, total_mmk")) {
      return ownOrder ? { rows: [{ payment_method: "cod", total_mmk: "12000" }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }
    if (sql.startsWith("UPDATE public.orders")) return updateRows;
    if (sql.includes("JOIN public.shops")) return { rows: [orderRow()], rowCount: 1 };
    if (sql.includes("FROM public.order_items")) return { rows: [], rowCount: 0 };
    if (sql.includes("SELECT id FROM public.orders")) {
      return ownOrder ? { rows: [{ id: ORDER }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 1 };
  });
  return { pool, seen };
}
const call = (pool, method, path, body, id = ADMIN) =>
  handleRider({ pool, user: user(id), method, url: url(path), body });

describe("admin assign/unassign", () => {
  it("assigns ready order to online rider and records event", async () => {
    const { pool, seen } = makePool();
    const res = await call(pool, "POST", `/v1/admin/orders/${ORDER}/assign`, { riderId: RIDER });
    expect(res.status).toBe(200);
    const riderLock = seen.find(([s]) => s.includes("FROM public.riders WHERE id"));
    expect(riderLock[0]).toContain("FOR SHARE");
    const upd = seen.find(([s]) => s.startsWith("UPDATE public.orders"));
    expect(upd[0]).toContain("status IN ('ready','assigned','delivery_failed')");
    expect(seen.some(([s, a]) => s.includes("order_status_events") && a[1] === "assigned")).toBe(true);
  });
  it("rejects offline/inactive rider, non-assignable order, missing order", async () => {
    expect((await call(makePool({ rider: riderRow({ is_online: false }) }).pool, "POST", `/v1/admin/orders/${ORDER}/assign`, { riderId: RIDER })).status).toBe(409);
    expect((await call(makePool({ rider: riderRow({ is_active: false }) }).pool, "POST", `/v1/admin/orders/${ORDER}/assign`, { riderId: RIDER })).status).toBe(409);
    const noUpd = makePool({ updateRows: { rows: [], rowCount: 0 } });
    expect((await call(noUpd.pool, "POST", `/v1/admin/orders/${ORDER}/assign`, { riderId: RIDER })).status).toBe(409);
    const missing = makePool({ updateRows: { rows: [], rowCount: 0 }, ownOrder: false });
    expect((await call(missing.pool, "POST", `/v1/admin/orders/${ORDER}/assign`, { riderId: RIDER })).status).toBe(404);
  });
  it("unassign returns order to ready; customer/rider cannot use admin routes", async () => {
    const { pool, seen } = makePool();
    expect((await call(pool, "POST", `/v1/admin/orders/${ORDER}/unassign`, {})).status).toBe(200);
    expect(seen.some(([s, a]) => s.includes("order_status_events") && a[1] === "unassigned")).toBe(true);
    expect((await call(makePool({ role: "customer" }).pool, "POST", `/v1/admin/orders/${ORDER}/assign`, { riderId: RIDER }, OTHER_USER)).status).toBe(403);
    expect((await call(makePool({ role: "rider" }).pool, "GET", "/v1/admin/riders", undefined, RIDER_USER)).status).toBe(403);
    expect((await handleRider({ pool, user: null, method: "GET", url: url("/v1/admin/riders") })).status).toBe(401);
  });
});

describe("rider self-service", () => {
  const riderPool = (opts = {}) => makePool({ role: "rider", ...opts });
  it("lists own orders scoped by rider_id and toggles online", async () => {
    const { pool, seen } = riderPool();
    const res = await call(pool, "GET", "/v1/rider/orders", undefined, RIDER_USER);
    expect(res.status).toBe(200);
    const list = seen.find(([s]) => s.includes("JOIN public.shops"));
    expect(list[0]).toContain("o.rider_id = $1::uuid");
    expect(list[1][0]).toBe(RIDER);
    const tog = await call(pool, "PATCH", "/v1/rider/online", { isOnline: false }, RIDER_USER);
    expect(tog).toMatchObject({ status: 200, body: { rider: { isOnline: false } } });
    const onlineUpdate = seen.find(([sql]) => sql.startsWith("UPDATE public.riders"));
    expect(onlineUpdate[0]).toContain("(is_active = true OR $2 = false)");
    expect((await call(pool, "PATCH", "/v1/rider/online", { isOnline: "yes" }, RIDER_USER)).status).toBe(400);
  });
  it("hydrates the rider's own order list with item snapshots", async () => {
    const { pool, seen } = riderPool();
    pool.client.query.mockImplementation(async (sql, args) => {
      seen.push([sql, args]);
      if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql) || sql.includes("set_config")) return { rows: [], rowCount: 0 };
      if (sql.includes("FROM public.user_roles")) return { rows: [{ role: "rider" }], rowCount: 1 };
      if (sql.includes("FROM public.riders WHERE user_id")) return { rows: [riderRow()], rowCount: 1 };
      if (sql.includes("JOIN public.shops")) return { rows: [orderRow()], rowCount: 1 };
      if (sql.includes("FROM public.order_items WHERE order_id = ANY")) return { rows: [{
        order_id: ORDER, id: "77777777-7777-4777-8777-777777777777",
        menu_item_id: "88888888-8888-4888-8888-888888888888",
        item_name_snapshot: "ထမင်း", option_snapshot: "အကြီး",
        unit_price_mmk: "6000", quantity: 2, line_note: "", line_total_mmk: "12000",
      }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });
    const res = await call(pool, "GET", "/v1/rider/orders", undefined, RIDER_USER);
    expect(res).toMatchObject({
      status: 200,
      body: { orders: [{ id: ORDER, items: [{ name: "ထမင်း", quantity: 2, unitPriceMmk: 6000 }] }] },
    });
    const itemQuery = seen.find(([sql]) => sql.includes("FROM public.order_items WHERE order_id = ANY"));
    expect(itemQuery?.[1]).toEqual([[ORDER]]);
  });

  it("prevents inactive riders from going online but lets them force offline", async () => {
    const { pool, seen } = riderPool({ rider: riderRow({ is_active: false, is_online: false }) });
    const denied = await call(pool, "PATCH", "/v1/rider/online", { isOnline: true }, RIDER_USER);
    expect(denied).toMatchObject({ status: 403, body: { error: "Inactive rider cannot go online" } });
    expect(seen.some(([sql]) => sql.startsWith("UPDATE public.riders"))).toBe(false);
    const offline = await call(pool, "PATCH", "/v1/rider/online", { isOnline: false }, RIDER_USER);
    expect(offline.status).toBe(200);
    expect(seen.some(([sql]) => sql.startsWith("UPDATE public.riders") && sql.includes("(is_active = true OR $2 = false)"))).toBe(true);
  });

  it("pickup/delivered/failed transitions with events", async () => {
    const { pool, seen } = riderPool();
    expect((await call(pool, "POST", `/v1/rider/orders/${ORDER}/pickup`, {}, RIDER_USER)).status).toBe(200);
    expect((await call(pool, "POST", `/v1/rider/orders/${ORDER}/delivered`, {}, RIDER_USER)).status).toBe(200);
    const del = seen.filter(([s]) => s.startsWith("UPDATE public.orders")).at(-1);
    expect(del[0]).toContain("o.status = 'picked_up'");
    expect(del[1][2]).toBe(12000); // COD defaults to total
    expect((await call(pool, "POST", `/v1/rider/orders/${ORDER}/failed`, { reason: "ဖုန်းမကိုင်" }, RIDER_USER)).status).toBe(200);
    expect((await call(pool, "POST", `/v1/rider/orders/${ORDER}/failed`, {}, RIDER_USER)).status).toBe(400);
  });

  it("blocks inactive riders from delivery state changes but preserves read-only order access", async () => {
    const { pool, seen } = riderPool({ rider: riderRow({ is_active: false }) });
    const read = await call(pool, "GET", "/v1/rider/orders", undefined, RIDER_USER);
    expect(read.status).toBe(200);
    for (const action of ["pickup", "delivered", "failed"]) {
      const res = await call(pool, "POST", `/v1/rider/orders/${ORDER}/${action}`, { reason: "မပို့နိုင်" }, RIDER_USER);
      expect(res.status).toBe(403);
    }
    expect(seen.some(([sql]) => sql.startsWith("UPDATE public.orders"))).toBe(false);
    const own = seen.find(([sql]) => sql.includes("FROM public.riders WHERE user_id"));
    expect(own[0]).toContain("FOR SHARE");
  });
  it("COD differing amount requires note", async () => {
    const { pool } = riderPool();
    expect((await call(pool, "POST", `/v1/rider/orders/${ORDER}/delivered`, { codCollectedMmk: 10000 }, RIDER_USER)).status).toBe(400);
    expect((await call(pool, "POST", `/v1/rider/orders/${ORDER}/delivered`, { codCollectedMmk: 10000, codNote: "2000 လျှော့" }, RIDER_USER)).status).toBe(200);
    expect((await call(pool, "POST", `/v1/rider/orders/${ORDER}/delivered`, { codCollectedMmk: -1 }, RIDER_USER)).status).toBe(400);
  });
  it("other rider order 404, invalid transition 409, customer/admin cannot use rider routes", async () => {
    const other = riderPool({ updateRows: { rows: [], rowCount: 0 }, ownOrder: false });
    expect((await call(other.pool, "POST", `/v1/rider/orders/${ORDER}/pickup`, {}, OTHER_USER)).status).toBe(404);
    const badState = riderPool({ updateRows: { rows: [], rowCount: 0 }, ownOrder: true });
    expect((await call(badState.pool, "POST", `/v1/rider/orders/${ORDER}/pickup`, {}, RIDER_USER)).status).toBe(409);
    expect((await call(makePool({ role: "customer" }).pool, "GET", "/v1/rider/orders", undefined, OTHER_USER)).status).toBe(403);
    expect((await call(makePool({ role: "admin" }).pool, "GET", "/v1/rider/orders", undefined, ADMIN)).status).toBe(403);
  });
});
