import { describe, expect, it } from "vitest";
import type { Order } from "../types";
import {
  addRiderNote, allItemsPicked, assignRider, changeDue, isRiderOnline,
  mapsSearchUrl, pickedCount, pickedItemKey, riderDailySummaryText,
  riderEarningsByDay, riderQueue, riderStats, togglePickedItem,
} from "../rider-logic";
import { demoRiders, demoSeedState as seedState } from "../seed";
import { migrateState } from "../store";

const NOW = new Date("2026-12-19T12:00:00").getTime();
const min = 60_000;
const [riderA, riderB] = demoRiders();

function order(overrides: Partial<Order> = {}): Order {
  return {
    id: "o1", code: "SMH-1", shopId: "s1", shopName: "ဆိုင်", customerName: "မောင်မောင်",
    phone: "09123456789", wardId: "ward-1", wardName: "ရပ်ကွက် (၁)", address: "လမ်း ၁",
    landmark: "", note: "", paymentMethod: "cod",
    items: [
      { itemId: "i1", name: "ထမင်း", unitPrice: 4500, qty: 1 },
      { itemId: "i2", name: "ဟင်း", option: "အစပ်များ", unitPrice: 3000, qty: 2 },
    ],
    subtotal: 10500, deliveryFee: 1000, total: 11500, etaMinutes: 35,
    placedAt: NOW - 20 * min, etaDeadline: NOW + 15 * min, acceptDeadline: NOW - 10 * min,
    status: "assigned", riderId: riderA.id, riderName: riderA.name,
    history: [{ status: "assigned", at: NOW - 5 * min }],
    ...overrides,
  };
}

describe("online / offline (Section 3)", () => {
  it("online requires admin-active AND rider online; undefined = online", () => {
    expect(isRiderOnline(riderA)).toBe(true);
    expect(isRiderOnline({ ...riderA, isOnline: undefined })).toBe(true);
    expect(isRiderOnline({ ...riderA, isOnline: false })).toBe(false);
    expect(isRiderOnline({ ...riderA, isActive: false, isOnline: true })).toBe(false);
  });

  it("admin cannot assign an offline rider", () => {
    const offline = { ...riderB, isOnline: false };
    expect(assignRider(order({ status: "ready", riderId: undefined }), offline, NOW))
      .toMatchObject({ ok: false, reason: "rider-offline" });
    expect(assignRider(order({ status: "ready", riderId: undefined }), riderB, NOW).ok).toBe(true);
  });

  it("v5 -> v6 migration defaults isOnline from isActive, keeps data", () => {
    const state = seedState();
    const old = {
      ...state, schemaVersion: 5,
      riders: state.riders.map((r) => ({ ...r, isDemo: false, isOnline: undefined })),
      orders: state.orders.map((o) => ({ ...o, isDemo: false })),
    };
    const migrated = migrateState(old);
    expect(migrated.schemaVersion).toBe(11);
    expect(migrated.riders[0].isOnline).toBe(true);
    expect(migrated.riders[2].isOnline).toBe(false); // admin-inactive demo rider
    expect(migrated.orders.length).toBe(state.orders.length);
  });
});

describe("rider queue groups", () => {
  it("groups pickup / delivering / done-today sorted by ETA, own orders only", () => {
    const orders = [
      order({ id: "late-pickup", etaDeadline: NOW + 30 * min }),
      order({ id: "early-pickup", status: "preparing", etaDeadline: NOW + 5 * min }),
      order({ id: "delivering", status: "picked_up", etaDeadline: NOW + 10 * min }),
      order({ id: "done", status: "delivered", deliveredAt: NOW - 30 * min, codCollected: 11500 }),
      order({ id: "done-yesterday", status: "delivered", deliveredAt: NOW - 26 * 60 * min }),
      order({ id: "other-rider", riderId: riderB.id }),
      order({ id: "failed-pre-pickup", status: "delivery_failed" }),
      order({
        id: "failed-post-pickup", status: "delivery_failed", pickedUpAt: NOW - 2 * min,
        history: [
          { status: "assigned", at: NOW - 6 * min },
          { status: "picked_up", at: NOW - 2 * min },
          { status: "delivery_failed", at: NOW - min },
        ],
      }),
    ];
    const q = riderQueue(orders, riderA.id, NOW);
    expect(q.pickup.map((o) => o.id)).toEqual(["early-pickup", "late-pickup"]);
    expect(q.delivering.map((o) => o.id)).toEqual(["delivering"]);
    expect(q.custodyAttention.map((o) => o.id)).toEqual(["failed-post-pickup"]);
    expect(q.doneToday.map((o) => o.id)).toEqual(["done"]);
  });
});

describe("stats + earnings", () => {
  const done = (id: string, deliveredAt: number, etaDeadline: number, cod = 10000, fee = 1000) =>
    order({ id, status: "delivered", deliveredAt, etaDeadline, codCollected: cod, deliveryFee: fee, total: cod });

  it("today stats with honest on-time percent; null when none", () => {
    const orders = [
      done("a", NOW - 60 * min, NOW - 50 * min), // on time
      done("b", NOW - 30 * min, NOW - 45 * min), // 15 min late
      done("c", NOW - 26 * 60 * min, NOW - 26 * 60 * min), // yesterday
    ];
    const today = riderStats(orders, riderA.id, NOW, 1);
    expect(today).toMatchObject({ deliveries: 2, codCollected: 20000, deliveryFees: 2000, onTime: 1, late: 1, onTimePercent: 50 });
    expect(riderStats(orders, riderA.id, NOW, 7).deliveries).toBe(3);
    expect(riderStats([], riderA.id, NOW, 1).onTimePercent).toBeNull();
  });

  it("earnings by day returns 7 oldest-first buckets", () => {
    const byDay = riderEarningsByDay([done("a", NOW - 10 * min, NOW)], riderA.id, NOW, 7);
    expect(byDay).toHaveLength(7);
    expect(byDay[6].deliveries).toBe(1);
    expect(byDay[0].deliveries).toBe(0);
    expect(byDay[0].dayTs).toBeLessThan(byDay[6].dayTs);
  });

  it("daily summary text carries the real figures", () => {
    const text = riderDailySummaryText(riderA.name, riderStats([done("a", NOW - 10 * min, NOW)], riderA.id, NOW, 1), NOW, true);
    expect(text).toContain(riderA.name);
    expect(text).toContain("ပို့ပြီး: 1 ခု");
    expect(text).toContain("အပ်ပြီး ✓");
  });
});

describe("pickup checklist + change + notes", () => {
  it("toggles items persistently on the order; all-picked detection", () => {
    let o = order();
    const k0 = pickedItemKey(o.items[0], 0);
    const k1 = pickedItemKey(o.items[1], 1);
    expect(allItemsPicked(o)).toBe(false);
    o = togglePickedItem(o, k0);
    expect(pickedCount(o)).toBe(1);
    o = togglePickedItem(o, k1);
    expect(allItemsPicked(o)).toBe(true);
    o = togglePickedItem(o, k0); // untick
    expect(pickedCount(o)).toBe(1);
    expect(allItemsPicked(o)).toBe(false);
  });

  it("change calculator: change due and shortfall", () => {
    expect(changeDue(11500, 20000)).toEqual({ change: 8500, shortBy: 0 });
    expect(changeDue(11500, 11500)).toEqual({ change: 0, shortBy: 0 });
    expect(changeDue(11500, 10000)).toEqual({ change: 0, shortBy: 1500 });
  });

  it("rider notes append with timestamps; blank ignored", () => {
    let o = addRiderNote(order(), "Customer ဖုန်းမကိုင်ပါ", NOW);
    o = addRiderNote(o, "  ", NOW + min);
    o = addRiderNote(o, "လိပ်စာရှေ့ ရောက်ပြီ", NOW + 2 * min);
    expect(o.riderNotes).toEqual([
      { at: NOW, text: "Customer ဖုန်းမကိုင်ပါ" },
      { at: NOW + 2 * min, text: "လိပ်စာရှေ့ ရောက်ပြီ" },
    ]);
  });

  it("maps link is an address search query, honestly encoded", () => {
    const url = mapsSearchUrl(["လမ်း ၁", "", "ရပ်ကွက် (၁)", "မိုင်းဆတ်"]);
    expect(url.startsWith("https://www.google.com/maps/search/?api=1&query=")).toBe(true);
    expect(decodeURIComponent(url)).toContain("လမ်း ၁, ရပ်ကွက် (၁), မိုင်းဆတ်");
  });
});
