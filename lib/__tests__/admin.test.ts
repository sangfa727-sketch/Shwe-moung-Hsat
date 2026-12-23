import { describe, expect, it } from "vitest";
import type { Order } from "../types";
import { isShopOpenNow, shopOpenState } from "../logic";
import {
  adminCancelOrder, adminDashboard, adminSalesByDay, attentionQueue,
  bulkAssignRider, canAdminCancel, deleteShop, exportStateJson,
  filterByDateRange, findUniqueRider, groupAdminOrders, isPendingTooLong, moveWard,
  parseImportedState, reportCsv, reportForRange, setShopSuspended,
  settlementMarkKey, shopStats, toggleSettlementMark, topShops,
} from "../admin-logic";
import { demoRiders, demoSeedState as seedState } from "../seed";
import { migrateState } from "../store";

const NOW = new Date("2026-12-19T12:00:00").getTime();
const rider = demoRiders()[0];

function order(overrides: Partial<Order> = {}): Order {
  return {
    id: "o1", code: "SMH-1", shopId: "shop-shwe", shopName: "ရွှေတောင်",
    customerName: "မောင်မောင်", phone: "09123456789", wardId: "ward-1", wardName: "ရပ်ကွက် (၁)",
    address: "လမ်းမ", landmark: "", note: "", paymentMethod: "cod",
    items: [{ itemId: "i1", name: "ထမင်း", unitPrice: 4500, qty: 2 }],
    subtotal: 9000, deliveryFee: 1000, total: 10000, etaMinutes: 35,
    placedAt: NOW, etaDeadline: NOW + 35 * 60_000, acceptDeadline: NOW + 10 * 60_000,
    status: "ready", readyAt: NOW, history: [{ status: "ready", at: NOW }],
    ...overrides,
  };
}

describe("dashboard + attention", () => {
  it("splits COD vs prepaid delivered revenue today", () => {
    const orders = [
      order({ id: "a", status: "delivered", deliveredAt: NOW, codCollected: 10000 }),
      order({ id: "b", status: "delivered", deliveredAt: NOW, paymentMethod: "kbzpay", total: 8000 }),
      order({ id: "c", status: "cancelled" }),
      order({ id: "d", status: "pending", placedAt: NOW - 24 * 3600_000 }),
    ];
    const d = adminDashboard(orders, NOW);
    expect(d.ordersToday).toBe(3);
    expect(d.deliveredToday).toBe(2);
    expect(d.cancelledToday).toBe(1);
    expect(d.codToday).toBe(10000);
    expect(d.prepaidToday).toBe(8000);
    expect(d.revenueToday).toBe(18000);
  });

  it("attention queue ranks failed > unassigned > overdue > pending-long, deduped", () => {
    const orders = [
      order({ id: "p", status: "pending", placedAt: NOW - 6 * 60_000, acceptDeadline: NOW + 4 * 60_000 }),
      order({ id: "od", status: "preparing", etaDeadline: NOW - 60_000 }),
      order({ id: "un", status: "ready" }),
      order({ id: "f", status: "delivery_failed", etaDeadline: NOW - 60_000 }),
      order({ id: "ok", status: "preparing" }),
    ];
    expect(attentionQueue(orders, NOW).map((a) => a.order.id)).toEqual(["f", "un", "od", "p"]);
    expect(isPendingTooLong(orders[0], NOW)).toBe(true);
    expect(isPendingTooLong(order({ status: "pending", placedAt: NOW }), NOW)).toBe(false);
  });

  it("7-day chart and top shops use delivered sales", () => {
    const orders = [
      order({ id: "a", status: "delivered", deliveredAt: NOW, codCollected: 10000 }),
      order({ id: "b", status: "delivered", deliveredAt: NOW - 24 * 3600_000, placedAt: NOW - 24 * 3600_000, shopId: "s2", shopName: "ဆိုင်၂", subtotal: 20000 }),
    ];
    const days = adminSalesByDay(orders, 7, NOW);
    expect(days).toHaveLength(7);
    expect(days[6]).toMatchObject({ label: "ဒီနေ့", orders: 1, delivered: 1, revenue: 10000 });
    expect(topShops(orders, 7, 5, NOW)[0]).toMatchObject({ shopName: "ဆိုင်၂", sales: 20000 });
  });
});

describe("admin order ops", () => {
  it("groups attention/active/done/ended", () => {
    const groups = groupAdminOrders([
      order({ id: "1", status: "ready" }),
      order({ id: "2", status: "preparing" }),
      order({ id: "3", status: "delivered", deliveredAt: NOW }),
      order({ id: "4", status: "cancelled" }),
    ], NOW);
    expect(groups.map((g) => [g.group, g.orders.length])).toEqual([
      ["attention", 1], ["active", 1], ["done", 1], ["ended", 1],
    ]);
  });

  it("date range filter is inclusive by local day", () => {
    const orders = [
      order({ id: "a", placedAt: NOW }),
      order({ id: "b", placedAt: NOW - 3 * 24 * 3600_000 }),
    ];
    expect(filterByDateRange(orders, NOW - 24 * 3600_000, NOW).map((o) => o.id)).toEqual(["a"]);
    expect(filterByDateRange(orders, null, null)).toHaveLength(2);
  });

  it("bulk assign skips ineligible and already-same-rider orders", () => {
    const orders = [
      order({ id: "a", status: "ready" }),
      order({ id: "b", status: "preparing" }),
      order({ id: "c", status: "pending" }),
      order({ id: "d", status: "assigned", riderId: rider.id }),
    ];
    const r = bulkAssignRider(orders, ["a", "b", "c", "d"], rider, NOW);
    expect(r.assigned).toBe(2);
    expect(r.skipped).toHaveLength(2);
    expect(r.orders.find((o) => o.id === "a")?.status).toBe("assigned");
    expect(r.orders.find((o) => o.id === "b")?.riderId).toBe(rider.id);
  });

  it("fails closed for duplicate rider IDs and ambiguous order IDs during assignment", () => {
    const duplicateRiders = [rider, { ...rider, name: "Conflicting Rider" }];
    expect(findUniqueRider(duplicateRiders, rider.id)).toBeUndefined();
    expect(findUniqueRider([rider], rider.id)).toBe(rider);
    const duplicateOrder = order({ id: "duplicate", code: "SMH-DUP" });
    const result = bulkAssignRider(
      [duplicateOrder, { ...duplicateOrder, shopId: "shop-other", code: "SMH-DUP-2" }],
      ["duplicate"],
      rider,
      NOW,
    );
    expect(result.assigned).toBe(0);
    expect(result.skipped).toHaveLength(2);
    expect(result.orders.every((entry) => entry.riderId === undefined)).toBe(true);
  });

  it("admin cancel needs a reason and blocks picked_up/delivered", () => {
    expect(canAdminCancel(order({ status: "preparing" }))).toBe(true);
    expect(canAdminCancel(order({ status: "picked_up" }))).toBe(false);
    expect(adminCancelOrder(order({ status: "ready" }), "  ", NOW)).toMatchObject({ ok: false, reason: "reason-required" });
    const r = adminCancelOrder(order({ status: "ready" }), "ဆိုင် ပိတ်သွားလို့", NOW);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.order.status).toBe("cancelled");
      expect(r.order.endReason).toBe("ဆိုင် ပိတ်သွားလို့");
      expect(r.order.history.at(-1)).toMatchObject({ status: "cancelled", reason: "ဆိုင် ပိတ်သွားလို့" });
    }
  });
});

describe("shops + wards", () => {
  it("suspension overrides open toggle and hours", () => {
    const state = seedState();
    const shop = { ...state.shops[0], isOpen: true };
    expect(isShopOpenNow(shop, NOW)).toBe(true);
    const suspended = setShopSuspended(shop, true, "စစ်ဆေးနေသည်");
    expect(shopOpenState(suspended, NOW)).toEqual({ open: false, reason: "suspended" });
    expect(setShopSuspended(suspended, false).isSuspended).toBe(false);
  });

  it("delete guard: orders block deletion; clean shop deletes with menu", () => {
    const state = seedState();
    const withOrders = state.shops.find((s) => state.orders.some((o) => o.shopId === s.id))!;
    expect(deleteShop(state, withOrders.id)).toEqual({ ok: false, reason: "has-orders" });
    const clean = { ...state, orders: [] };
    const r = deleteShop(clean, clean.shops[0].id);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.shops.some((s) => s.id === clean.shops[0].id)).toBe(false);
      expect(r.items.some((i) => i.shopId === clean.shops[0].id)).toBe(false);
    }
  });

  it("shop stats count today/pending/sales/menu", () => {
    const state = seedState();
    const shopId = state.shops[0].id;
    const s = shopStats(
      { orders: [order({ shopId, status: "delivered", deliveredAt: NOW }), order({ id: "x", shopId, status: "pending" })],
        items: state.items },
      shopId, NOW,
    );
    expect(s).toMatchObject({ ordersToday: 2, pending: 1, deliveredToday: 1, salesToday: 9000 });
    expect(s.menuCount).toBeGreaterThan(0);
  });

  it("ward reorder swaps neighbours and clamps at edges", () => {
    const state = seedState();
    const [a, b] = state.wards;
    expect(moveWard(state.wards, a.id, 1).slice(0, 2).map((w) => w.id)).toEqual([b.id, a.id]);
    expect(moveWard(state.wards, a.id, -1)).toBe(state.wards);
  });
});

describe("settlement marks + reports + backup", () => {
  it("toggle mark on/off by date|kind|id key", () => {
    const key = settlementMarkKey("2026-12-19", "shop", "s1");
    const on = toggleSettlementMark({}, key, NOW);
    expect(on[key].paidAt).toBe(NOW);
    expect(toggleSettlementMark(on, key, NOW)).toEqual({});
  });

  it("range report aggregates status/ward/shop and CSV carries totals", () => {
    const orders = [
      order({ id: "a", status: "delivered", deliveredAt: NOW, codCollected: 10000 }),
      order({ id: "b", status: "delivered", deliveredAt: NOW, paymentMethod: "wave", wardName: "ရပ်ကွက် (၂)" }),
      order({ id: "c", status: "rejected" }),
      order({ id: "old", status: "delivered", placedAt: NOW - 40 * 24 * 3600_000 }),
    ];
    const r = reportForRange(orders, NOW - 6 * 24 * 3600_000, NOW);
    expect(r).toMatchObject({ placed: 3, delivered: 2, cancelled: 1, foodSubtotal: 18000, codCollected: 10000, prepaid: 10000 });
    expect(r.byWard).toHaveLength(2);
    expect(reportCsv(r, () => "2026-12-19")).toContain("ပို့ဆောင်ပြီး,2");
  });

  it("export → import round-trips; invalid files rejected with Burmese error", () => {
    const state = seedState();
    const ok = parseImportedState(exportStateJson(state, NOW));
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.state.shops).toHaveLength(state.shops.length);
      expect(migrateState(ok.state).schemaVersion).toBe(11);
    }
    expect(parseImportedState("not json")).toMatchObject({ ok: false });
    expect(parseImportedState(JSON.stringify({ state: { wards: [] } }))).toMatchObject({ ok: false });
  });

  it("v4 → v5 migration adds settlementMarks, keeps data", () => {
    const state = seedState();
    const old = { ...state, schemaVersion: 4, settlementMarks: undefined,
      shops: state.shops.map((s) => ({ ...s, isDemo: false })),
      items: state.items.map((i) => ({ ...i, isDemo: false })),
      orders: state.orders.map((o) => ({ ...o, isDemo: false })),
      riders: state.riders.map((r) => ({ ...r, isDemo: false })),
      wards: state.wards.map((w) => ({ ...w, isDemo: false })),
    };
    const migrated = migrateState(old as never);
    expect(migrated.schemaVersion).toBe(11);
    expect(migrated.settlementMarks).toEqual({});
    expect(migrated.shops).toHaveLength(state.shops.length);
  });
});
