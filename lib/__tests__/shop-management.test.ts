import { afterEach, describe, expect, it, vi } from "vitest";
const request = vi.hoisted(() => vi.fn());
vi.mock("../api-client", () => ({ neonApiRequest: request }));
afterEach(() => vi.resetAllMocks());
const SHOP = "33333333-3333-4333-8333-333333333333";
describe("Shop Owner management API adapter", () => {
  it("lists server-scoped shops and validates the response shape", async () => {
    request.mockResolvedValueOnce({ shops: [{ id: SHOP, name: "ဆိုင် A" }], limit: 100, offset: 0 });
    const api = await import("../shop-management");
    await expect(api.listManagedShops()).resolves.toEqual([{ id: SHOP, name: "ဆိုင် A" }]);
    expect(request).toHaveBeenCalledWith("/v1/shop/management/shops?limit=100");
    request.mockResolvedValueOnce({ shops: null });
    await expect(api.listManagedShops()).rejects.toThrow("Invalid Shop Owner response");
  });
  it("rejects malformed ids before issuing a request", async () => {
    const api = await import("../shop-management");
    await expect(api.getManagedShop("../other-owner")).rejects.toThrow("Invalid shop id");
    expect(request).not.toHaveBeenCalled();
  });
  it("accepts only a detail response whose shop and every menu item match the requested shop", async () => {
    request.mockResolvedValueOnce({
      shop: { id: SHOP }, menuCategories: [], menuItems: [{ id: "m1", shopId: SHOP }], limit: 100, offset: 0,
    });
    const api = await import("../shop-management");
    await expect(api.getManagedShop(SHOP)).resolves.toMatchObject({ shop: { id: SHOP } });
    request.mockResolvedValueOnce({
      shop: { id: SHOP }, menuCategories: [], menuItems: [{ id: "m2", shopId: "other-shop" }], limit: 100, offset: 0,
    });
    await expect(api.getManagedShop(SHOP)).rejects.toThrow("Invalid Shop Owner detail response");
  });
});
