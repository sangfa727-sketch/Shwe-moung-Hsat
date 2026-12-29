import { describe, expect, it, vi } from "vitest";

vi.mock("./authenticated-context.mjs", () => ({
  inAuthenticatedTransaction: vi.fn((_pool, _user, callback) => callback(_pool.client)),
}));
import { handleShopManagement } from "./shop-management.mjs";

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const SHOP = "33333333-3333-4333-8333-333333333333";
const user = (id = OWNER) => ({
  id,
  jwtClaims: { sub: id, iss: "https://auth.example.test", aud: "https://auth.example.test", exp: Math.floor(Date.now() / 1000) + 3600 },
});
const url = (path) => new URL(`https://api.example.test${path}`);

function poolWith(query) {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      return query(sql, params);
    },
  };
  return { client, calls };
}
const shopRow = {
  id: SHOP, owner_user_id: OWNER, name: "ဆိုင် A", description: "",
  ward_id: "44444444-4444-4444-8444-444444444444", ward_name: "ရပ်ကွက် 1",
  category_id: "66666666-6666-4666-8666-666666666666", category_name: "မြန်မာစာ",
  phone: null, address: null, landmark: null, cover_image_url: null,
  prep_minutes: 10, min_order_mmk: "1000", is_open: false,
  open_time: null, close_time: null, closed_days: [], is_suspended: false,
  suspend_reason: null, approval_status: "pending", rejection_reason: null,
  applied_at: "2026-01-01T00:00:00Z", reviewed_at: null,
};

describe("Shop Owner management read API", () => {
  it("does not match unrelated routes and rejects unauthenticated callers", async () => {
    const pool = poolWith(() => ({ rows: [], rowCount: 0 }));
    expect(await handleShopManagement({ pool, user: user(), method: "GET", url: url("/v1/shop/orders") })).toBeNull();
    expect((await handleShopManagement({ pool, user: null, method: "GET", url: url("/v1/shop/management/shops") })).status).toBe(401);
  });

  it("requires the shop_owner role", async () => {
    const pool = poolWith((sql) => sql.includes("user_roles")
      ? { rows: [], rowCount: 0 } : { rows: [], rowCount: 0 });
    const result = await handleShopManagement({ pool, user: user(), method: "GET", url: url("/v1/shop/management/shops") });
    expect(result.status).toBe(403);
  });

  it("lists only shops owned by the verified subject, never a caller-supplied owner id", async () => {
    const pool = poolWith((sql) => sql.includes("user_roles")
      ? { rows: [{ role: "shop_owner" }], rowCount: 1 }
      : { rows: [shopRow], rowCount: 1 });
    const result = await handleShopManagement({ pool, user: user(), method: "GET", url: url("/v1/shop/management/shops?limit=20") });
    expect(result.status).toBe(200);
    expect(result.body.shops[0]).toMatchObject({ id: SHOP, name: "ဆိုင် A", approvalStatus: "pending", minOrderMmk: 1000, wardName: "ရပ်ကွက် 1", category: "မြန်မာစာ" });
    const shopQuery = pool.calls.find((c) => c.sql.includes("FROM public.shops"));
    expect(shopQuery.sql).toContain("WHERE s.owner_user_id = $1::uuid");
    expect(shopQuery.sql).toContain("LEFT JOIN public.shop_categories c");
    expect(shopQuery.sql).toContain("LEFT JOIN public.wards w");
    expect(shopQuery.params).toEqual([OWNER, 20, 0]);
  });

  it("returns a shop and only its non-archived menu after checking ownership", async () => {
    const pool = poolWith((sql) => {
      if (sql.includes("user_roles")) return { rows: [{ role: "shop_owner" }], rowCount: 1 };
      if (sql.includes("FROM public.shops")) return { rows: [shopRow], rowCount: 1 };
      if (sql.includes("shop_menu_categories")) return { rows: [{ name: "အစားအစာ", sort_order: 0 }], rowCount: 1 };
      if (sql.includes("FROM public.menu_items")) return { rows: [{
        id: "55555555-5555-4555-8555-555555555555", shop_id: SHOP,
        name: "မုန့်", description: "", price_mmk: "2500", category_name: "အစားအစာ",
        photo_url: "https://images.example.test/a.jpg", is_available: true, is_popular: false,
        options: [], option_prices: {}, is_archived: false,
      }], rowCount: 1 };
      throw new Error("Unexpected query");
    });
    const result = await handleShopManagement({ pool, user: user(), method: "GET", url: url(`/v1/shop/management/shops/${SHOP}`) });
    expect(result.status).toBe(200);
    expect(result.body.shop.id).toBe(SHOP);
    expect(result.body.menuCategories).toEqual([{ name: "အစားအစာ", sortOrder: 0 }]);
    expect(result.body.menuItems[0]).toMatchObject({ shopId: SHOP, name: "မုန့်", price: 2500, photoUrl: "https://images.example.test/a.jpg" });
    const itemQuery = pool.calls.find((c) => c.sql.includes("FROM public.menu_items"));
    expect(itemQuery.sql).toContain("shop_id = $1::uuid AND is_archived = false");
    expect(itemQuery.params[0]).toBe(SHOP);
  });

  it("hides another owner's shop as 404 and rejects malformed ids/pagination", async () => {
    const pool = poolWith((sql) => sql.includes("user_roles")
      ? { rows: [{ role: "shop_owner" }], rowCount: 1 }
      : { rows: [], rowCount: 0 });
    expect((await handleShopManagement({ pool, user: user(), method: "GET", url: url(`/v1/shop/management/shops/${SHOP}`) })).status).toBe(404);
    expect((await handleShopManagement({ pool, user: user(), method: "GET", url: url("/v1/shop/management/shops/not-a-uuid") })).status).toBe(400);
    expect((await handleShopManagement({ pool, user: user(), method: "GET", url: url("/v1/shop/management/shops?limit=101") })).status).toBe(400);
    expect((await handleShopManagement({ pool, user: user(), method: "POST", url: url("/v1/shop/management/shops") })).status).toBe(405);
  });

  it("does not permit a different owner's id to become the SQL ownership parameter", async () => {
    const pool = poolWith((sql) => sql.includes("user_roles")
      ? { rows: [{ role: "shop_owner" }], rowCount: 1 } : { rows: [], rowCount: 0 });
    await handleShopManagement({ pool, user: user(OWNER), method: "GET", url: url(`/v1/shop/management/shops/${SHOP}`) });
    const shopQuery = pool.calls.find((c) => c.sql.includes("FROM public.shops"));
    expect(shopQuery.params).toEqual([OWNER, SHOP]);
    expect(shopQuery.params).not.toContain(OTHER);
  });
});
