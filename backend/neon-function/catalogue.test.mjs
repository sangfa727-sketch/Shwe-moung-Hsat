import { describe, expect, it, vi } from "vitest";
import { handleCatalogue, parsePagination } from "./catalogue.mjs";

const SHOP_ID = "22222222-2222-4222-8222-222222222222";
const WARD_ID = "33333333-3333-4333-8333-333333333333";

function poolWith(handler) {
  return { query: vi.fn(handler) };
}
const url = (path) => new URL(`https://api.example.test${path}`);

describe("catalogue pagination", () => {
  it("defaults and bounds limit/offset", () => {
    expect(parsePagination(new URLSearchParams())).toEqual({ limit: 50, offset: 0 });
    expect(parsePagination(new URLSearchParams("limit=100&offset=10000"))).toEqual({ limit: 100, offset: 10000 });
    expect(parsePagination(new URLSearchParams("limit=101"))).toBeNull();
    expect(parsePagination(new URLSearchParams("limit=0"))).toBeNull();
    expect(parsePagination(new URLSearchParams("offset=-1"))).toBeNull();
    expect(parsePagination(new URLSearchParams("limit=abc"))).toBeNull();
  });
});

describe("catalogue read API", () => {
  it("returns null for non-catalogue routes", async () => {
    const pool = poolWith(async () => ({ rows: [] }));
    expect(await handleCatalogue({ pool, url: url("/v1/me") })).toBeNull();
    expect(pool.query).not.toHaveBeenCalled();
  });

  it("lists active wards with numeric money", async () => {
    const pool = poolWith(async (sql, args) => {
      expect(sql).toContain("is_active = true");
      expect(args).toEqual([50, 0]);
      return { rows: [{ id: WARD_ID, name: "ရပ်ကွက် ၁", delivery_fee_mmk: "1000", delivery_minutes: 20, sort_order: 1 }] };
    });
    const res = await handleCatalogue({ pool, url: url("/v1/catalogue/wards") });
    expect(res.status).toBe(200);
    expect(res.body.wards[0]).toMatchObject({ deliveryFeeMmk: 1000, deliveryMinutes: 20 });
  });

  it("lists only approved non-suspended shops, filters bound as parameters", async () => {
    const pool = poolWith(async (sql, args) => {
      expect(sql).toContain("approval_status = 'approved'");
      expect(sql).toContain("is_suspended = false");
      expect(sql).not.toContain(WARD_ID); // never interpolated
      expect(args).toEqual([WARD_ID, null, "ရှမ်း", 10, 0]);
      return { rows: [] };
    });
    const res = await handleCatalogue({ pool, url: url(`/v1/catalogue/shops?ward_id=${WARD_ID}&q=${encodeURIComponent("ရှမ်း")}&limit=10`) });
    expect(res).toMatchObject({ status: 200, body: { shops: [] } });
  });

  it("rejects invalid filter ids and oversized search without querying", async () => {
    const pool = poolWith(async () => ({ rows: [] }));
    expect((await handleCatalogue({ pool, url: url("/v1/catalogue/shops?ward_id=nope") })).status).toBe(400);
    expect((await handleCatalogue({ pool, url: url(`/v1/catalogue/shops?q=${"x".repeat(81)}`) })).status).toBe(400);
    expect((await handleCatalogue({ pool, url: url("/v1/catalogue/shops/not-a-uuid") })).status).toBe(400);
    expect(pool.query).not.toHaveBeenCalled();
  });

  it("returns shop detail with menu categories, 404 when invisible", async () => {
    const shopRow = {
      id: SHOP_ID, name: "ဆိုင်", description: "", phone: null, address: null, landmark: null,
      cover_image_url: null, ward_id: WARD_ID, ward_name: "ရပ်ကွက် ၁", category_id: null,
      category_name: null, prep_minutes: 15, min_order_mmk: "3000", is_open: true,
      open_time: null, close_time: null, closed_days: [],
    };
    const pool = poolWith(async (sql) => sql.includes("shop_menu_categories")
      ? { rows: [{ name: "အဓိက", sort_order: 0 }] }
      : { rows: [shopRow] });
    const res = await handleCatalogue({ pool, url: url(`/v1/catalogue/shops/${SHOP_ID}`) });
    expect(res.status).toBe(200);
    expect(res.body.shop).toMatchObject({ minOrderMmk: 3000, isOpen: true });
    expect(res.body.menuCategories).toEqual([{ name: "အဓိက", sortOrder: 0 }]);

    const empty = poolWith(async () => ({ rows: [] }));
    expect((await handleCatalogue({ pool: empty, url: url(`/v1/catalogue/shops/${SHOP_ID}`) })).status).toBe(404);
  });

  it("serves menu of a visible shop excluding archived items", async () => {
    const pool = poolWith(async (sql, args) => {
      expect(sql).toContain("is_archived = false");
      expect(sql).toContain("approval_status = 'approved'");
      expect(args).toEqual([SHOP_ID, 50, 0]);
      return { rows: [{ id: "i1", shop_id: SHOP_ID, name: "ခေါက်ဆွဲ", description: "", price_mmk: "2500", category_name: "အဓိက", photo_url: null, is_available: false, is_popular: true, options: [], option_prices: {} }] };
    });
    const res = await handleCatalogue({ pool, url: url(`/v1/catalogue/shops/${SHOP_ID}/menu`) });
    expect(res.status).toBe(200);
    expect(res.body.menuItems[0]).toMatchObject({ priceMmk: 2500, isAvailable: false });
  });

  it("404s menu of invisible shop but 200s empty menu of visible shop", async () => {
    const invisible = poolWith(async () => ({ rows: [] }));
    expect((await handleCatalogue({ pool: invisible, url: url(`/v1/catalogue/shops/${SHOP_ID}/menu`) })).status).toBe(404);

    let call = 0;
    const visibleEmpty = poolWith(async () => (++call === 1 ? { rows: [] } : { rows: [{ "?column?": 1 }] }));
    const res = await handleCatalogue({ pool: visibleEmpty, url: url(`/v1/catalogue/shops/${SHOP_ID}/menu`) });
    expect(res).toMatchObject({ status: 200, body: { menuItems: [] } });
  });

  it("returns generic 500 on database failure", async () => {
    const pool = poolWith(async () => { throw new Error("connection string leaked"); });
    const res = await handleCatalogue({ pool, url: url("/v1/catalogue/wards") });
    expect(res).toEqual({ status: 500, body: { error: "Internal server error" } });
  });
});
