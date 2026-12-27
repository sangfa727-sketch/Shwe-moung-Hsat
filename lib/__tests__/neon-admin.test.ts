import { afterEach, describe, expect, it, vi } from "vitest";

const request = vi.hoisted(() => vi.fn());
vi.mock("../api-client", () => ({ neonApiRequest: request }));

afterEach(() => vi.resetAllMocks());

const order = {
  id: "order-1", code: "BB-1", shopId: "shop-1", shopName: "Shop",
  customerName: "Customer", customerPhone: "09123456789", wardId: "ward-1",
  wardName: "Ward", deliveryAddress: "Street", landmark: "", customerNote: "",
  paymentMethod: "cod" as const, subtotalMmk: 1000, deliveryFeeMmk: 500,
  totalMmk: 1500, etaMinutes: 30, placedAt: "2026-12-27T10:00:00Z",
  etaDeadline: "2026-12-27T10:30:00Z", acceptDeadline: "2026-12-27T10:10:00Z",
  status: "assigned" as const, endReason: null, prepExtraMinutes: 0, readyAt: null,
};

describe("Neon Admin API client", () => {
  it("loads provisioned riders and uses server-side assign/unassign transitions", async () => {
    request.mockResolvedValueOnce({ riders: [{ id: "r1", name: "Rider", phone: "09111111111", vehicleNote: null, isActive: true, isOnline: true }] })
      .mockResolvedValueOnce({ order: { ...order, riderId: "r1" } })
      .mockResolvedValueOnce({ order: { ...order, status: "ready", riderId: null } });
    const { listNeonAdminRiders, assignNeonAdminRider, unassignNeonAdminRider } = await import("../neon-admin");
    await expect(listNeonAdminRiders()).resolves.toMatchObject([{ id: "r1", isOnline: true }]);
    await expect(assignNeonAdminRider("order-1", "r1")).resolves.toMatchObject({ riderId: "r1" });
    await expect(unassignNeonAdminRider("order-1")).resolves.toMatchObject({ status: "ready" });
    expect(request).toHaveBeenNthCalledWith(1, "/v1/admin/riders");
    expect(request).toHaveBeenNthCalledWith(2, "/v1/admin/orders/order-1/assign", { method: "POST", body: { riderId: "r1" } });
    expect(request).toHaveBeenNthCalledWith(3, "/v1/admin/orders/order-1/unassign", { method: "POST", body: {} });
  });

  it("loads shop queues and submits only explicit moderation actions", async () => {
    request.mockResolvedValueOnce({ shops: [{ id: "s1", approvalStatus: "pending" }] })
      .mockResolvedValueOnce({ shop: { id: "s1", approvalStatus: "approved" } })
      .mockResolvedValueOnce({ shop: { id: "s1", approvalStatus: "rejected" } });
    const { listNeonAdminShops, reviewNeonAdminShop } = await import("../neon-admin");
    await expect(listNeonAdminShops()).resolves.toMatchObject([{ approvalStatus: "pending" }]);
    await expect(reviewNeonAdminShop("s1", "approve")).resolves.toMatchObject({ approvalStatus: "approved" });
    await expect(reviewNeonAdminShop("s1", "reject", "မပြည့်စုံ")).resolves.toMatchObject({ approvalStatus: "rejected" });
    expect(request).toHaveBeenNthCalledWith(1, "/v1/admin/shops?status=pending");
    expect(request).toHaveBeenNthCalledWith(2, "/v1/admin/shops/s1/approve", { method: "POST", body: {} });
    expect(request).toHaveBeenNthCalledWith(3, "/v1/admin/shops/s1/reject", { method: "POST", body: { reason: "မပြည့်စုံ" } });
  });

  it("maps ward CRUD to the protected Admin endpoints", async () => {
    request.mockResolvedValueOnce({ wards: [] })
      .mockResolvedValueOnce({ ward: { id: "w1", name: "Ward", deliveryFeeMmk: 1000, deliveryMinutes: 20, sortOrder: 0, isActive: true } })
      .mockResolvedValueOnce({ ward: { id: "w1", name: "Ward 2", deliveryFeeMmk: 1500, deliveryMinutes: 25, sortOrder: 0, isActive: true } })
      .mockResolvedValueOnce({ deleted: true });
    const { listNeonAdminWards, createNeonAdminWard, updateNeonAdminWard, deleteNeonAdminWard } = await import("../neon-admin");
    await expect(listNeonAdminWards()).resolves.toEqual([]);
    await expect(createNeonAdminWard({ name: "Ward", deliveryFeeMmk: 1000, deliveryMinutes: 20 })).resolves.toMatchObject({ id: "w1" });
    await expect(updateNeonAdminWard("w1", { name: "Ward 2" })).resolves.toMatchObject({ name: "Ward 2" });
    await expect(deleteNeonAdminWard("w1")).resolves.toBeUndefined();
    expect(request).toHaveBeenNthCalledWith(2, "/v1/admin/wards", { method: "POST", body: { name: "Ward", deliveryFeeMmk: 1000, deliveryMinutes: 20 } });
    expect(request).toHaveBeenNthCalledWith(3, "/v1/admin/wards/w1", { method: "PATCH", body: { name: "Ward 2" } });
    expect(request).toHaveBeenNthCalledWith(4, "/v1/admin/wards/w1", { method: "DELETE" });
  });

  it("maps category visibility and CRUD to the Admin endpoints", async () => {
    request.mockResolvedValueOnce({ categories: [] })
      .mockResolvedValueOnce({ category: { id: "c1", name: "Electronics", isVisible: false } })
      .mockResolvedValueOnce({ category: { id: "c1", name: "Electronics", isVisible: true } })
      .mockResolvedValueOnce({ deleted: true });
    const { listNeonAdminCategories, createNeonAdminCategory, updateNeonAdminCategory, deleteNeonAdminCategory } = await import("../neon-admin");
    await expect(listNeonAdminCategories()).resolves.toEqual([]);
    await expect(createNeonAdminCategory({ name: "Electronics", isVisible: false })).resolves.toMatchObject({ isVisible: false });
    await expect(updateNeonAdminCategory("c1", { isVisible: true })).resolves.toMatchObject({ isVisible: true });
    await expect(deleteNeonAdminCategory("c1")).resolves.toBeUndefined();
    expect(request).toHaveBeenNthCalledWith(2, "/v1/admin/categories", { method: "POST", body: { name: "Electronics", isVisible: false } });
  });

  it("loads daily settlement and marks/unmarks payment without local-only claims", async () => {
    request.mockResolvedValueOnce({ date: "2026-12-27", commissionPercent: null, shops: [], riders: [] })
      .mockResolvedValueOnce({ date: "2026-12-27", entityKind: "rider", entityId: "r1", paid: true });
    const { getNeonAdminSettlement, markNeonAdminSettlement } = await import("../neon-admin");
    await expect(getNeonAdminSettlement("2026-12-27")).resolves.toMatchObject({ date: "2026-12-27", commissionPercent: null });
    await expect(markNeonAdminSettlement({ date: "2026-12-27", entityKind: "rider", entityId: "r1", paid: true })).resolves.toBeUndefined();
    expect(request).toHaveBeenNthCalledWith(1, "/v1/admin/settlement?date=2026-12-27");
    expect(request).toHaveBeenNthCalledWith(2, "/v1/admin/settlement/marks", {
      method: "POST", body: { date: "2026-12-27", entityKind: "rider", entityId: "r1", paid: true },
    });
  });
});
