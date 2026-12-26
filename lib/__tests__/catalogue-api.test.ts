import { describe, expect, it } from "vitest";
import {
  chooseCatalogue, fetchApiCatalogue, mapApiMenuItem, mapApiShop, mapApiWard,
} from "../catalogue-api";

const ward = { id: "w1", name: "ရပ်ကွက် ၁", deliveryFeeMmk: 1000, deliveryMinutes: 20, sortOrder: 1 };
const shop = {
  id: "s1", name: "ဆိုင်", description: "d", phone: "09", address: "a", landmark: "l",
  coverImageUrl: "https://x/cover.jpg", wardId: "w1", wardName: "ရပ်ကွက် ၁",
  categoryId: "c1", categoryName: "ရှမ်းစာ", prepMinutes: 15, minOrderMmk: 3000,
  isOpen: true, openTime: "09:00:00", closeTime: "21:00:00", closedDays: [0, 9, "x"],
};
const item = {
  id: "i1", shopId: "s1", name: "ခေါက်ဆွဲ", description: "", priceMmk: "5000",
  categoryName: "ခေါက်ဆွဲ", photoUrl: "https://x/i.jpg", isAvailable: false,
  isPopular: true, options: ["အစပ်", ""], optionPrices: { "အစပ်": 500, other: 9 },
};
const demo = { wards: [{ id: "dw", name: "demo", deliveryFee: 1, deliveryMinutes: 1, isDemo: true }], shops: [], items: [] };

describe("catalogue mapper", () => {
  it("maps ward/shop/item to existing types", () => {
    expect(mapApiWard(ward)).toEqual({ id: "w1", name: "ရပ်ကွက် ၁", deliveryFee: 1000, deliveryMinutes: 20 });
    const s = mapApiShop(shop)!;
    expect(s.category).toBe("ရှမ်းစာ");
    expect(s.minOrder).toBe(3000);
    expect(s.openTime).toBe("09:00");
    expect(s.closedDays).toEqual([0]);
    expect(s.coverPhotoDataUrl).toBe("https://x/cover.jpg");
    expect(s.isDemo).toBeUndefined();
    const i = mapApiMenuItem(item)!;
    expect(i.price).toBe(5000);
    expect(i.isAvailable).toBe(false);
    expect(i.options).toEqual(["အစပ်"]);
    expect(i.optionPrices).toEqual({ "အစပ်": 500 });
  });
  it("rejects malformed rows", () => {
    expect(mapApiWard(null)).toBeNull();
    expect(mapApiShop({ id: "s" })).toBeNull();
    expect(mapApiMenuItem({})).toBeNull();
  });
});

describe("catalogue fallback", () => {
  const ok = (body: unknown) => async () => ({ ok: true, json: async () => body });
  it("no base URL -> null -> demo", async () => {
    expect(await fetchApiCatalogue(undefined)).toBeNull();
    expect(chooseCatalogue(null, demo).source).toBe("demo");
  });
  it("unreachable API -> demo", async () => {
    const fail = async () => { throw new Error("offline"); };
    expect(await fetchApiCatalogue("https://api", fail)).toBeNull();
  });
  it("empty API catalogue -> demo (not seeded yet)", async () => {
    const fetchFn = async (url: string) =>
      ok(url.includes("wards") ? { wards: [] } : { shops: [] })();
    expect(await fetchApiCatalogue("https://api/", fetchFn)).toBeNull();
  });
  it("real API data -> api source with menu", async () => {
    const fetchFn = async (url: string) =>
      ok(url.includes("/wards") ? { wards: [ward] }
        : url.includes("/menu") ? { menuItems: [item] }
        : { shops: [shop] })();
    const api = await fetchApiCatalogue("https://api", fetchFn);
    const chosen = chooseCatalogue(api, demo);
    expect(chosen.source).toBe("api");
    expect(chosen.shops[0].name).toBe("ဆိုင်");
    expect(chosen.items).toHaveLength(1);
  });
});
