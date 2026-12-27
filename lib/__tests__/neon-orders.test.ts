import { afterEach, describe, expect, it, vi } from "vitest";

const request = vi.hoisted(() => vi.fn());
vi.mock("../api-client", () => ({ neonApiRequest: request }));

afterEach(() => vi.resetAllMocks());

const base = {
  id: "order-1", code: "BB-12345678", shopId: "shop-1", shopName: "Shop",
  customerName: "Customer", customerPhone: "09123456789", wardId: "ward-1",
  wardName: "Ward", deliveryAddress: "No. 1", landmark: "", customerNote: "",
  paymentMethod: "cod" as const, subtotalMmk: 1000, deliveryFeeMmk: 500,
  totalMmk: 1500, etaMinutes: 30, placedAt: "2026-12-27T10:00:00.000Z",
  etaDeadline: "2026-12-27T10:30:00.000Z", acceptDeadline: "2026-12-27T10:10:00.000Z",
  status: "pending" as const, endReason: null, prepExtraMinutes: 0,
  readyAt: null,
  items: [{ id: "line-1", menuItemId: "item-1", name: "Rice", option: null,
    unitPriceMmk: 1000, quantity: 1, note: "", lineTotalMmk: 1000 }],
};

describe("Neon customer orders", () => {
  it("maps server snapshots and timestamps into the app Order model", async () => {
    const { mapNeonOrder } = await import("../neon-orders");
    const order = mapNeonOrder(base);
    expect(order).toMatchObject({
      id: "order-1", phone: "09123456789", subtotal: 1000, deliveryFee: 500,
      total: 1500, status: "pending", isDemo: false,
      items: [{ itemId: "item-1", qty: 1, unitPrice: 1000 }],
    });
    expect(order.placedAt).toBe(Date.parse(base.placedAt));
    expect(order.history).toEqual([]);
  });

  it("sends only item identifiers, quantities and customer input; server owns prices", async () => {
    request.mockResolvedValueOnce({ order: base });
    const { createNeonOrder } = await import("../neon-orders");
    const result = await createNeonOrder({
      cart: { shopId: "shop-1", lines: [{ itemId: "item-1", qty: 2, option: "Large", note: "Less spicy" }] },
      customerName: "Customer", customerPhone: "09123456789", wardId: "ward-1",
      deliveryAddress: "No. 1", landmark: "", customerNote: "", paymentMethod: "cod",
      idempotencyKey: "c8a9f20b-7d0b-4d7c-8a4b-2b56f52f7c61",
    });
    expect(result.order.id).toBe("order-1");
    expect(request).toHaveBeenCalledWith("/v1/orders", expect.objectContaining({
      method: "POST",
      body: expect.objectContaining({
        shopId: "shop-1",
        items: [{ menuItemId: "item-1", quantity: 2, option: "Large", note: "Less spicy" }],
      }),
    }));
    const body = request.mock.calls[0][1].body;
    expect(body).not.toHaveProperty("total");
    expect(body).not.toHaveProperty("unitPrice");
  });

  it("hydrates list results and returns server-confirmed cancellations", async () => {
    request.mockResolvedValueOnce({ orders: [base], limit: 50, offset: 0 })
      .mockResolvedValueOnce({ order: { ...base, status: "cancelled" } })
      .mockResolvedValueOnce({ order: { ...base, status: "cancelled" } });
    const { listNeonOrders, cancelNeonOrder } = await import("../neon-orders");
    await expect(listNeonOrders()).resolves.toMatchObject([{ id: "order-1", items: [{ itemId: "item-1" }] }]);
    await expect(cancelNeonOrder("order-1")).resolves.toMatchObject({ status: "cancelled" });
    expect(request).toHaveBeenNthCalledWith(1, "/v1/orders?limit=50&offset=0");
    expect(request).toHaveBeenNthCalledWith(2, "/v1/orders/order-1/cancel", expect.objectContaining({ method: "POST" }));
    expect(request).toHaveBeenNthCalledWith(3, "/v1/orders/order-1");
  });

  it("uses the shop-owner list endpoint and server transition actions", async () => {
    request.mockResolvedValueOnce({ orders: [base], limit: 100, offset: 0 })
      .mockResolvedValueOnce({ order: { ...base, status: "accepted" } });
    const { listNeonShopOrders, updateNeonShopOrder } = await import("../neon-orders");
    await expect(listNeonShopOrders()).resolves.toMatchObject([{ id: "order-1", items: [{ itemId: "item-1" }] }]);
    await expect(updateNeonShopOrder("order-1", "accept", { prepExtraMinutes: 10 }))
      .resolves.toMatchObject({ status: "accepted" });
    expect(request).toHaveBeenNthCalledWith(1, "/v1/shop/orders?limit=100&offset=0");
    expect(request).toHaveBeenNthCalledWith(2, "/v1/shop/orders/order-1/accept", {
      method: "POST", body: { prepExtraMinutes: 10 },
    });
  });

  it("uses rider-scoped endpoints for assigned orders, online state and delivery transitions", async () => {
    request.mockResolvedValueOnce({ orders: [base], limit: 100, offset: 0 })
      .mockResolvedValueOnce({ rider: { isOnline: false } })
      .mockResolvedValueOnce({ order: { ...base, status: "picked_up" } });
    const { listNeonRiderOrders, setNeonRiderOnline, updateNeonRiderDelivery } = await import("../neon-orders");
    await expect(listNeonRiderOrders()).resolves.toMatchObject([{ id: "order-1", items: [{ itemId: "item-1" }] }]);
    await expect(setNeonRiderOnline(false)).resolves.toEqual({ isOnline: false });
    await expect(updateNeonRiderDelivery("order-1", "pickup")).resolves.toMatchObject({ status: "picked_up" });
    expect(request).toHaveBeenNthCalledWith(1, "/v1/rider/orders?limit=100&offset=0");
    expect(request).toHaveBeenNthCalledWith(2, "/v1/rider/online", { method: "PATCH", body: { isOnline: false } });
    expect(request).toHaveBeenNthCalledWith(3, "/v1/rider/orders/order-1/pickup", { method: "POST", body: {} });
  });

  it("loads Admin orders from the server-filtered and paginated endpoint", async () => {
    request.mockResolvedValueOnce({ orders: [{ ...base, status: "assigned", riderId: "rider-1" }], limit: 100, offset: 0 })
      .mockResolvedValueOnce({ orders: [], limit: 100, offset: 100 });
    const { listNeonAdminOrders } = await import("../neon-orders");
    await expect(listNeonAdminOrders("assigned")).resolves.toMatchObject([
      { id: "order-1", status: "assigned", riderId: "rider-1" },
    ]);
    await expect(listNeonAdminOrders("all", 100)).resolves.toEqual([]);
    expect(request).toHaveBeenNthCalledWith(1, "/v1/admin/orders?status=assigned&limit=100&offset=0");
    expect(request).toHaveBeenNthCalledWith(2, "/v1/admin/orders?status=all&limit=100&offset=100");
    await expect(listNeonAdminOrders("all", -1)).rejects.toThrow("Invalid Admin order offset");
  });

  it("maps rider assignment, delivery, COD and shop contact snapshots from the server", async () => {
    const { mapNeonOrder } = await import("../neon-orders");
    const assignedAt = "2026-12-27T10:05:00.000Z";
    const pickedUpAt = "2026-12-27T10:12:00.000Z";
    const deliveredAt = "2026-12-27T10:25:00.000Z";
    const order = mapNeonOrder({
      ...base,
      status: "delivered",
      riderId: "rider-1",
      riderName: "Rider",
      riderPhone: "09111111111",
      assignedAt,
      pickedUpAt,
      deliveredAt,
      codCollectedMmk: "1500",
      codNote: null,
      deliveryFailReason: null,
      failedAt: null,
      shopPhone: "09222222222",
      shopAddress: "Shop street",
      shopLandmark: "Near market",
    });
    expect(order).toMatchObject({
      riderId: "rider-1",
      riderName: "Rider",
      riderPhone: "09111111111",
      codCollected: 1500,
      shopPhone: "09222222222",
      shopAddress: "Shop street",
      shopLandmark: "Near market",
      status: "delivered",
    });
    expect(order.assignedAt).toBe(Date.parse(assignedAt));
    expect(order.pickedUpAt).toBe(Date.parse(pickedUpAt));
    expect(order.deliveredAt).toBe(Date.parse(deliveredAt));
  });

  it("rejects invalid server timestamps rather than silently corrupting ETA", async () => {
    const { mapNeonOrder } = await import("../neon-orders");
    expect(() => mapNeonOrder({ ...base, etaDeadline: "not-a-date" })).toThrow("invalid timestamp");
  });
});
