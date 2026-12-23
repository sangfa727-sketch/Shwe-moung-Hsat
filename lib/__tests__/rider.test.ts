import { describe, expect, it } from "vitest";
import type { Order, Rider } from "../types";
import { transitionOrder } from "../order-logic";
import {
  adminCancelFailed, amountToCollect, assignRider, canAssignRider, deliverOrder, mutateRiderOrder,
  deliveredTiming, failDelivery, findRiderOrder, pickupOrder, riderActiveDeliveries,
  riderDaySummary, riderQueue, riderStats, riderDailySummaryText, settlementCsv, settlementForDay, settlementText, unassignRider,
} from "../rider-logic";
import { demoRiders, demoSeedState as seedState } from "../seed";
import { migrateState } from "../store";

const NOW = new Date("2026-12-19T10:00:00").getTime();
const riders = demoRiders();
const riderA = riders[0];
const riderB = riders[1];
const inactive = riders[2];

function baseOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: "o1", code: "SMH-20261219-001", shopId: "shop-shwe", shopName: "ရွှေတောင် စားသောက်ဆိုင်",
    customerName: "မောင်မောင်", phone: "09123456789", wardId: "ward-1", wardName: "ရပ်ကွက် (၁)",
    address: "လမ်းမ ၁၂", landmark: "", note: "", paymentMethod: "cod",
    items: [{ itemId: "i1", name: "ကြက်သားဟင်း + ထမင်း", unitPrice: 4500, qty: 2 }],
    subtotal: 9000, deliveryFee: 1000, total: 10000, etaMinutes: 35,
    placedAt: NOW, etaDeadline: NOW + 35 * 60_000, acceptDeadline: NOW + 10 * 60_000,
    status: "ready", readyAt: NOW, history: [{ status: "ready", at: NOW }],
    ...overrides,
  };
}

describe("rider order detail isolation", () => {
  it("does not resolve another rider's order with a colliding ID", () => {
    const own = baseOrder({ riderId: riderA.id });
    const other = baseOrder({ shopId: "other-shop", riderId: riderB.id });
    expect(findRiderOrder([other, own], riderA.id, own.id)).toBe(own);
  });

  it("fails closed when the same rider has duplicate order IDs across shops", () => {
    const first = baseOrder({ riderId: riderA.id });
    const second = baseOrder({ shopId: "other-shop", riderId: riderA.id });
    expect(findRiderOrder([first, second], riderA.id, first.id)).toBeUndefined();
  });
});

describe("rider queue duplicate identity handling", () => {
  it("withholds every matching order ID across shops and reports excluded rows", () => {
    const first = baseOrder({ id: "collision", shopId: "shop-a", riderId: riderA.id, status: "assigned" });
    const second = baseOrder({ id: "collision", shopId: "shop-b", riderId: riderA.id, status: "picked_up" });
    const unique = baseOrder({ id: "unique", riderId: riderA.id, status: "ready" });
    const queue = riderQueue([first, second, unique], riderA.id, NOW);

    expect(queue.pickup.map((order) => order.id)).toEqual(["unique"]);
    expect(queue.delivering).toHaveLength(0);
    expect(queue.ambiguousOrderCount).toBe(2);
  });

  it("detects duplicate IDs even when one matching row is in today's completed section", () => {
    const active = baseOrder({ id: "cross-section", riderId: riderA.id, status: "assigned" });
    const delivered = baseOrder({ id: "cross-section", shopId: "shop-b", riderId: riderA.id,
      status: "delivered", deliveredAt: NOW });
    const queue = riderQueue([active, delivered], riderA.id, NOW);

    expect(queue.pickup).toHaveLength(0);
    expect(queue.doneToday).toHaveLength(0);
    expect(queue.ambiguousOrderCount).toBe(2);
  });

  it("keeps unique orders and returns an empty queue for a missing rider identity", () => {
    const unique = baseOrder({ id: "unique", riderId: riderA.id, status: "assigned" });
    expect(riderQueue([unique], riderA.id, NOW).pickup).toEqual([unique]);
    expect(riderQueue([unique], "", NOW)).toMatchObject({
      pickup: [], delivering: [], custodyAttention: [], doneToday: [], ambiguousOrderCount: 0,
    });
  });
});

describe("rider mutation ownership", () => {
  it("allows a rider to mutate an order still assigned to that rider", () => {
    const assigned = baseOrder({ status: "assigned", riderId: riderA.id });
    const result = mutateRiderOrder([assigned], riderA.id, assigned.id, assigned.shopId,
      (current) => ({ ...current, status: "picked_up" }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.orders[0].status).toBe("picked_up");
  });

  it("rejects a stale rider action after the order is reassigned", () => {
    const reassigned = baseOrder({ status: "assigned", riderId: riderB.id });
    const result = mutateRiderOrder([reassigned], riderA.id, reassigned.id, reassigned.shopId,
      (current) => ({ ...current, status: "picked_up" }));
    expect(result).toMatchObject({ ok: false, reason: "rejected" });
    expect(reassigned.status).toBe("assigned");
    expect(reassigned.riderId).toBe(riderB.id);
  });

  it("does not let a rider-side callback transfer ownership to another rider", () => {
    const assigned = baseOrder({ status: "assigned", riderId: riderA.id });
    const result = mutateRiderOrder([assigned], riderA.id, assigned.id, assigned.shopId,
      (current) => ({ ...current, riderId: riderB.id }));
    expect(result).toMatchObject({ ok: false, reason: "rejected" });
    expect(assigned.riderId).toBe(riderA.id);
  });

  it("fails closed for missing or duplicate tenant-scoped order identities", () => {
    const assigned = baseOrder({ status: "assigned", riderId: riderA.id });
    expect(mutateRiderOrder([assigned], "", assigned.id, assigned.shopId, (current) => current))
      .toMatchObject({ ok: false, reason: "rejected" });
    expect(mutateRiderOrder([assigned, { ...assigned }], riderA.id, assigned.id, assigned.shopId,
      (current) => ({ ...current, status: "picked_up" })))
      .toMatchObject({ ok: false, reason: "ambiguous" });
  });
});

describe("rider transition timestamp validation", () => {
  const invalidTimestamps = [
    Number.NaN,
    Number.POSITIVE_INFINITY,
    -1,
    Number.MAX_SAFE_INTEGER + 1,
    8_640_000_000_000_001,
  ];

  it.each(invalidTimestamps)("rejects invalid transition timestamp %s without mutating the order", (now) => {
    const ready = baseOrder();
    const assigned = assignRider(ready, riderA, NOW).order;
    const picked = pickupOrder(assigned, NOW).order;
    const failed = failDelivery(assigned, "မပို့နိုင်ပါ", NOW).order;

    expect(assignRider(ready, riderA, now)).toMatchObject({ ok: false, reason: "invalid-timestamp", order: ready });
    expect(unassignRider(assigned, now)).toMatchObject({ ok: false, reason: "invalid-timestamp", order: assigned });
    expect(pickupOrder(assigned, now)).toMatchObject({ ok: false, reason: "invalid-timestamp", order: assigned });
    expect(deliverOrder(picked, {}, now)).toMatchObject({ ok: false, reason: "invalid-timestamp", order: picked });
    expect(failDelivery(assigned, "မပို့နိုင်ပါ", now)).toMatchObject({ ok: false, reason: "invalid-timestamp", order: assigned });
    expect(adminCancelFailed(failed, "ပယ်ဖျက်ရန်", now)).toMatchObject({ ok: false, reason: "invalid-timestamp", order: failed });
  });

  it("accepts a valid epoch timestamp at the lower bound", () => {
    const result = assignRider(baseOrder(), riderA, 0);
    expect(result.ok).toBe(true);
    expect(result.order.assignedAt).toBe(0);
  });
});

describe("assignment rules", () => {
  it("assigns an active rider to a ready order -> assigned with snapshot", () => {
    const r = assignRider(baseOrder(), riderA, NOW);
    expect(r.ok).toBe(true);
    expect(r.order.status).toBe("assigned");
    expect(r.order.riderId).toBe(riderA.id);
    expect(r.order.riderName).toBe(riderA.name);
    expect(r.order.riderPhone).toBe(riderA.phone);
    expect(r.order.assignedAt).toBe(NOW);
  });

  it("allows early assignment while accepted/preparing, ready then goes to assigned", () => {
    const preparing = baseOrder({ status: "preparing", readyAt: undefined });
    const assigned = assignRider(preparing, riderA, NOW);
    expect(assigned.ok).toBe(true);
    expect(assigned.order.status).toBe("preparing"); // kitchen state kept
    expect(assigned.order.riderId).toBe(riderA.id);
    const ready = transitionOrder(assigned.order, "ready", NOW + 60_000);
    expect(ready.ok).toBe(true);
    expect(ready.order.status).toBe("assigned");
    expect(ready.order.readyAt).toBe(NOW + 60_000);
  });

  it("blocks assignment for pending/delivered/cancelled and inactive riders", () => {
    expect(canAssignRider(baseOrder({ status: "pending" }))).toBe(false);
    expect(assignRider(baseOrder({ status: "pending" }), riderA, NOW)).toMatchObject({ ok: false, reason: "invalid-transition" });
    expect(assignRider(baseOrder({ status: "delivered" }), riderA, NOW).ok).toBe(false);
    expect(assignRider(baseOrder({ status: "cancelled" }), riderA, NOW).ok).toBe(false);
    expect(assignRider(baseOrder({ status: "picked_up" }), riderA, NOW).ok).toBe(false);
    expect(assignRider(baseOrder(), inactive, NOW)).toMatchObject({ ok: false, reason: "rider-inactive" });
  });

  it("reassigns before pickup and unassigns back to ready", () => {
    const assigned = assignRider(baseOrder(), riderA, NOW).order;
    const reassigned = assignRider(assigned, riderB, NOW + 60_000);
    expect(reassigned.ok).toBe(true);
    expect(reassigned.order.riderId).toBe(riderB.id);
    expect(reassigned.order.status).toBe("assigned");
    const unassigned = unassignRider(reassigned.order, NOW + 120_000);
    expect(unassigned.ok).toBe(true);
    expect(unassigned.order.status).toBe("ready");
    expect(unassigned.order.riderId).toBeUndefined();
    // Cannot unassign after pickup.
    const picked = pickupOrder(assigned, NOW).order;
    expect(unassignRider(picked, NOW).ok).toBe(false);
    expect(unassignRider(baseOrder(), NOW).ok).toBe(false); // no rider
  });
});

describe("pickup / deliver / COD", () => {
  it("pickup only from assigned; deliver only from picked_up", () => {
    expect(pickupOrder(baseOrder(), NOW).ok).toBe(false); // ready, no rider
    const assigned = assignRider(baseOrder(), riderA, NOW).order;
    expect(deliverOrder(assigned, {}, NOW).ok).toBe(false);
    const picked = pickupOrder(assigned, NOW + 60_000);
    expect(picked.ok).toBe(true);
    expect(picked.order.status).toBe("picked_up");
    expect(picked.order.pickedUpAt).toBe(NOW + 60_000);
    expect(pickupOrder(picked.order, NOW).ok).toBe(false);
  });

  it("COD collected defaults to total; different amount needs a note", () => {
    const picked = pickupOrder(assignRider(baseOrder(), riderA, NOW).order, NOW).order;
    const exact = deliverOrder(picked, {}, NOW + 600_000);
    expect(exact.ok).toBe(true);
    expect(exact.order.status).toBe("delivered");
    expect(exact.order.codCollected).toBe(10000);
    expect(exact.order.deliveredAt).toBe(NOW + 600_000);

    expect(deliverOrder(picked, { codCollected: 9500 }, NOW))
      .toMatchObject({ ok: false, reason: "cod-note-required" });
    const short = deliverOrder(picked, { codCollected: 9500, codNote: "အကြွေ မရှိလို့" }, NOW);
    expect(short.ok).toBe(true);
    expect(short.order.codCollected).toBe(9500);
    expect(short.order.codNote).toBe("အကြွေ မရှိလို့");
    expect(deliverOrder(picked, { codCollected: -1, codNote: "x" }, NOW))
      .toMatchObject({ ok: false, reason: "cod-invalid" });
    expect(deliverOrder(picked, { codCollected: 9500.5, codNote: "အကြွေ" }, NOW))
      .toMatchObject({ ok: false, reason: "cod-invalid" });
    expect(deliverOrder(picked, { codCollected: Number.MAX_SAFE_INTEGER + 1, codNote: "x" }, NOW))
      .toMatchObject({ ok: false, reason: "cod-invalid" });
    expect(deliverOrder(picked, {}, NOW).ok).toBe(true);
    expect(deliverOrder({ ...picked, total: Number.NaN }, {}, NOW))
      .toMatchObject({ ok: false, reason: "cod-invalid" });
  });

  it("KBZPay/Wave collect 0 cash; amountToCollect reflects that", () => {
    const kbz = baseOrder({ paymentMethod: "kbzpay" });
    expect(amountToCollect(kbz)).toBe(0);
    expect(amountToCollect(baseOrder())).toBe(10000);
    const picked = pickupOrder(assignRider(kbz, riderA, NOW).order, NOW).order;
    const done = deliverOrder(picked, { codCollected: 10000 }, NOW);
    expect(done.ok).toBe(true);
    expect(done.order.codCollected).toBe(0);
  });

  it("delivered timing is honest about on-time vs late", () => {
    const picked = pickupOrder(assignRider(baseOrder(), riderA, NOW).order, NOW).order;
    const early = deliverOrder(picked, {}, NOW + 20 * 60_000).order;
    expect(deliveredTiming(early)).toEqual({ onTime: true, minutes: 15 });
    const late = deliverOrder(picked, {}, NOW + 50 * 60_000).order;
    expect(deliveredTiming(late)).toEqual({ onTime: false, minutes: 15 });
    expect(deliveredTiming(picked)).toBeNull();
  });

  it("does not calculate delivery timing from malformed timestamps", () => {
    const delivered = baseOrder({ status: "delivered", deliveredAt: NOW + 10_000 });
    expect(deliveredTiming({ ...delivered, deliveredAt: Number.NaN })).toBeNull();
    expect(deliveredTiming({ ...delivered, deliveredAt: Number.POSITIVE_INFINITY })).toBeNull();
    expect(deliveredTiming({ ...delivered, etaDeadline: Number.NaN })).toBeNull();
    expect(deliveredTiming({ ...delivered, etaDeadline: Number.POSITIVE_INFINITY })).toBeNull();
  });
});

describe("failed delivery + retry / admin cancel", () => {
  it("fails from assigned/picked_up with a required reason", () => {
    const assigned = assignRider(baseOrder(), riderA, NOW).order;
    expect(failDelivery(assigned, "  ", NOW)).toMatchObject({ ok: false, reason: "reason-required" });
    expect(failDelivery(baseOrder(), "x", NOW).ok).toBe(false); // ready, not with rider
    const failed = failDelivery(pickupOrder(assigned, NOW).order, "Customer ဖုန်းမကိုင်ပါ", NOW + 60_000);
    expect(failed.ok).toBe(true);
    expect(failed.order.status).toBe("delivery_failed");
    expect(failed.order.deliveryFailReason).toBe("Customer ဖုန်းမကိုင်ပါ");
  });

  it("admin reassigns a failed order (retry) clearing the failure", () => {
    const assigned = assignRider(baseOrder(), riderA, NOW).order;
    const failed = failDelivery(assigned, "လိပ်စာ ရှာမတွေ့ပါ", NOW).order;
    const retry = assignRider(failed, riderB, NOW + 60_000);
    expect(retry.ok).toBe(true);
    expect(retry.order.status).toBe("assigned");
    expect(retry.order.riderId).toBe(riderB.id);
    expect(retry.order.deliveryFailReason).toBeUndefined();
    // History still records the failure.
    expect(retry.order.history.some((h) => h.status === "delivery_failed")).toBe(true);
  });

  it("blocks reassignment, unassignment, and cancellation after pickup failure until custody is resolved", () => {
    const assigned = assignRider(baseOrder(), riderA, NOW).order;
    const picked = pickupOrder(assigned, NOW + 10_000).order;
    const failed = failDelivery(picked, "Customer ဖုန်းမကိုင်ပါ", NOW + 20_000).order;

    expect(failed.pickedUpAt).toBe(NOW + 10_000);
    expect(assignRider(failed, riderB, NOW + 30_000))
      .toMatchObject({ ok: false, reason: "invalid-transition" });
    expect(unassignRider(failed, NOW + 30_000))
      .toMatchObject({ ok: false, reason: "invalid-transition" });
    expect(adminCancelFailed(failed, "ပယ်ဖျက်ရန်", NOW + 30_000))
      .toMatchObject({ ok: false, reason: "invalid-transition" });
  });

  it("fails closed when pickup history exists even if the legacy timestamp is missing", () => {
    const failed = baseOrder({
      status: "delivery_failed",
      riderId: riderA.id,
      pickedUpAt: undefined,
      history: [
        { status: "assigned", at: NOW },
        { status: "picked_up", at: NOW + 10_000 },
        { status: "delivery_failed", at: NOW + 20_000 },
      ],
    });
    expect(canAssignRider(failed)).toBe(false);
    expect(assignRider(failed, riderB, NOW + 30_000).ok).toBe(false);
    expect(unassignRider(failed, NOW + 30_000).ok).toBe(false);
    expect(adminCancelFailed(failed, "ပယ်ဖျက်ရန်", NOW + 30_000).ok).toBe(false);
  });

  it("fails closed for ambiguous failed legacy records without assignment evidence", () => {
    const ambiguous = baseOrder({
      status: "delivery_failed",
      riderId: riderA.id,
      history: [{ status: "delivery_failed", at: NOW }],
    });
    expect(canAssignRider(ambiguous)).toBe(false);
    expect(assignRider(ambiguous, riderB, NOW + 30_000).ok).toBe(false);
  });

  it("fails closed when an assigned status conflicts with existing pickup evidence", () => {
    const inconsistent = baseOrder({
      status: "assigned",
      riderId: riderA.id,
      pickedUpAt: NOW + 10_000,
    });
    expect(canAssignRider(inconsistent)).toBe(false);
    expect(assignRider(inconsistent, riderB, NOW + 30_000).ok).toBe(false);
    expect(unassignRider(inconsistent, NOW + 30_000).ok).toBe(false);
    expect(pickupOrder(inconsistent, NOW + 30_000).ok).toBe(false);
  });

  it("admin cancels a failed order with reason; not other states", () => {
    const assigned = assignRider(baseOrder(), riderA, NOW).order;
    const failed = failDelivery(assigned, "Customer က ငြင်းလိုက်ပါတယ်", NOW).order;
    expect(adminCancelFailed(failed, "", NOW)).toMatchObject({ ok: false, reason: "reason-required" });
    const cancelled = adminCancelFailed(failed, "Customer က ပယ်ခိုင်းပါတယ်", NOW);
    expect(cancelled.ok).toBe(true);
    expect(cancelled.order.status).toBe("cancelled");
    expect(cancelled.order.endReason).toBe("Customer က ပယ်ခိုင်းပါတယ်");
    expect(adminCancelFailed(assigned, "x", NOW).ok).toBe(false);
  });
});

describe("rider summaries", () => {
  it("withholds rider daily figures when COD, delivery fee, or date data is malformed", () => {
    const invalidCod = baseOrder({ id: "bad-cod", status: "delivered", deliveredAt: NOW + 600_000,
      riderId: riderA.id, codCollected: undefined });
    const summary = riderDaySummary([invalidCod], riderA.id, NOW);
    expect(summary.isComplete).toBe(false);
    expect(summary.codCollected).toBe(0);
    expect(summary.deliveryFees).toBe(0);
    expect(summary.issues.length).toBeGreaterThan(0);
    const stats = riderStats([invalidCod], riderA.id, NOW, 1);
    expect(stats.isComplete).toBe(false);
    expect(stats.codCollected).toBe(0);
    expect(riderDailySummaryText(riderA.name, stats, NOW, false)).toContain("စာရင်းမပြည့်စုံပါ");
  });

  it("rejects delivered stats without a valid ETA deadline", () => {
    const noEta = baseOrder({ id: "no-eta", status: "delivered", deliveredAt: NOW + 600_000,
      riderId: riderA.id, codCollected: 10000, etaDeadline: Number.NaN });
    const stats = riderStats([noEta], riderA.id, NOW, 1);
    expect(stats.isComplete).toBe(false);
    expect(stats.onTimePercent).toBeNull();
    expect(stats.deliveries).toBe(0);
  });

  it("excludes future deliveries from rider stats and rejects invalid windows", () => {
    const future = baseOrder({ id: "future", status: "delivered", deliveredAt: NOW + 2 * 86400_000,
      riderId: riderA.id, codCollected: 10000 });
    expect(riderStats([future], riderA.id, NOW, 1).deliveries).toBe(0);
    expect(riderStats([], riderA.id, NOW, 0).isComplete).toBe(false);
  });

  it("active deliveries sorted by ETA deadline; day summary totals", () => {
    const late = assignRider(baseOrder({ id: "late", etaDeadline: NOW + 60 * 60_000 }), riderA, NOW).order;
    const early = assignRider(baseOrder({ id: "early", etaDeadline: NOW + 10 * 60_000 }), riderA, NOW).order;
    const other = assignRider(baseOrder({ id: "other" }), riderB, NOW).order;
    expect(riderActiveDeliveries([late, early, other], riderA.id).map((o) => o.id)).toEqual(["early", "late"]);

    const done1 = deliverOrder(pickupOrder(early, NOW).order, {}, NOW + 600_000).order;
    const done2 = deliverOrder(
      pickupOrder(assignRider(baseOrder({ id: "d2", subtotal: 5000, deliveryFee: 1500, total: 6500 }), riderA, NOW).order, NOW).order,
      { codCollected: 6000, codNote: "လျှော့" }, NOW + 900_000,
    ).order;
    const summary = riderDaySummary([done1, done2, late], riderA.id, NOW);
    expect(summary).toMatchObject({ deliveries: 2, codCollected: 16000, deliveryFees: 2500, isComplete: true, issues: [] });
    // Another day sees nothing.
    expect(riderDaySummary([done1], riderA.id, NOW + 24 * 3600_000).deliveries).toBe(0);
  });
});

describe("settlement", () => {
  function delivered(overrides: Partial<Order>): Order {
    return baseOrder({ status: "delivered", deliveredAt: NOW + 600_000, riderId: riderA.id, riderName: riderA.name, codCollected: 10000, ...overrides });
  }
  const orders: Order[] = [
    delivered({ id: "s1" }), // shop-shwe COD 9000+1000, collected 10000
    delivered({ id: "s2", paymentMethod: "kbzpay", codCollected: 0 }), // shop-shwe KBZ 10000
    delivered({
      id: "s3", shopId: "shop-shan", shopName: "ရှမ်းတောင်တန်း ရှမ်းခေါက်ဆွဲ",
      subtotal: 6500, deliveryFee: 1500, total: 8000, paymentMethod: "wave", codCollected: 0,
      riderId: riderB.id, riderName: riderB.name,
    }),
    delivered({ id: "s4", deliveredAt: NOW - 24 * 3600_000 }), // yesterday — excluded
    baseOrder({ id: "s5", status: "assigned", riderId: riderA.id }), // not delivered — excluded
  ];

  it("per-shop and per-rider figures without a commission rate", () => {
    const s = settlementForDay(orders, NOW, null);
    expect(s.commissionPercent).toBeNull();
    expect(s.totals).toMatchObject({
      ordersDelivered: 3, itemsSubtotal: 24500, deliveryFees: 3500,
      codCollected: 10000, kbzpayAmount: 10000, waveAmount: 8000, commission: null,
    });
    const shwe = s.shops.find((x) => x.shopId === "shop-shwe")!;
    expect(shwe).toMatchObject({
      ordersDelivered: 2, itemsSubtotal: 18000, deliveryFees: 2000,
      codCollected: 10000, kbzpayAmount: 10000, waveAmount: 0,
      commission: null, subtotalAfterCommission: null,
    });
    const a = s.riders.find((x) => x.riderId === riderA.id)!;
    expect(a).toMatchObject({ deliveries: 2, deliveryFees: 2000, codToHandIn: 10000 });
    const b = s.riders.find((x) => x.riderId === riderB.id)!;
    expect(b).toMatchObject({ deliveries: 1, deliveryFees: 1500, codToHandIn: 0 });
  });

  it("commission only when a rate is set; fee stays separate; 0% is explicit", () => {
    const s = settlementForDay(orders, NOW, 10);
    const shwe = s.shops.find((x) => x.shopId === "shop-shwe")!;
    expect(shwe.commission).toBe(1800); // 10% of items subtotal only
    expect(shwe.subtotalAfterCommission).toBe(16200);
    expect(shwe.deliveryFees).toBe(2000); // untouched by commission
    expect(s.totals.commission).toBe(2450);

    const zero = settlementForDay(orders, NOW, 0);
    expect(zero.commissionPercent).toBe(0);
    expect(zero.totals.commission).toBe(0);
    expect(zero.shops[0].commission).toBe(0);
  });

  it("fails closed on incomplete or unsafe settlement source records", () => {
    const missingCod = delivered({ id: "missing-cod", codCollected: undefined });
    const invalidPayment = delivered({ id: "invalid-payment", paymentMethod: "cash" as Order["paymentMethod"] });
    const unsafeAmount = delivered({ id: "unsafe-amount", subtotal: Number.MAX_SAFE_INTEGER + 1 });
    const badRate = settlementForDay(orders, NOW, 101);

    for (const report of [
      settlementForDay([missingCod], NOW, null),
      settlementForDay([invalidPayment], NOW, null),
      settlementForDay([unsafeAmount], NOW, null),
      badRate,
    ]) {
      expect(report.isComplete).toBe(false);
      expect(report.issues.length).toBeGreaterThan(0);
      expect(report.shops).toHaveLength(0);
      expect(report.totals.ordersDelivered).toBe(0);
      expect(settlementText(report)).toContain("စာရင်းမပြည့်စုံပါ");
      expect(settlementCsv(report)).toContain("settlement_status,incomplete");
    }
  });

  it("fails closed on malformed rows, duplicate order IDs, and conflicting shop snapshots", () => {
    const duplicate = delivered({ id: "duplicate" });
    const duplicateReport = settlementForDay([duplicate, { ...duplicate }], NOW, null);
    const conflictReport = settlementForDay([
      delivered({ id: "shop-a", shopId: "same-shop", shopName: "Shop A" }),
      delivered({ id: "shop-b", shopId: "same-shop", shopName: "Shop B" }),
    ], NOW, null);
    const malformedRows = settlementForDay([null as unknown as Order], NOW, null);
    for (const report of [duplicateReport, conflictReport, malformedRows]) {
      expect(report.isComplete).toBe(false);
      expect(report.shops).toHaveLength(0);
      expect(report.issues.length).toBeGreaterThan(0);
    }
  });

  it("calculates a high-value 100% commission without intermediate floating-point overflow", () => {
    const amount = Number.MAX_SAFE_INTEGER;
    const report = settlementForDay([
      delivered({ id: "max-safe", subtotal: amount, deliveryFee: 0, total: amount, paymentMethod: "kbzpay", codCollected: 0 }),
    ], NOW, 100);
    expect(report.isComplete).toBe(true);
    expect(report.shops[0].commission).toBe(amount);
    expect(report.shops[0].subtotalAfterCommission).toBe(0);
  });

  it("fails closed when aggregated amounts exceed safe integer precision", () => {
    const large = Number.MAX_SAFE_INTEGER - 10;
    const report = settlementForDay([
      delivered({ id: "large-a", subtotal: large, deliveryFee: 0, total: large, paymentMethod: "kbzpay", codCollected: 0 }),
      delivered({ id: "large-b", subtotal: large, deliveryFee: 0, total: large, paymentMethod: "kbzpay", codCollected: 0 }),
    ], NOW, null);
    expect(report.isComplete).toBe(false);
    expect(report.issues.some((issue) => issue.reason.includes("safe integer"))).toBe(true);
    expect(report.shops).toHaveLength(0);
  });

  it("text and CSV exports carry the same figures", () => {
    const s = settlementForDay(orders, NOW, null);
    const text = settlementText(s);
    expect(text).toContain("မသတ်မှတ်ရသေးပါ");
    expect(text).toContain("24,500 ကျပ်");
    expect(text).toContain(riderA.name);
    const csv = settlementCsv(s);
    expect(csv).toContain("items_subtotal_mmk");
    expect(csv).toContain("not_set");
    expect(csv).toContain("24500");
    const csvRated = settlementCsv(settlementForDay(orders, NOW, 10));
    expect(csvRated).toContain("commission_percent,10");
    expect(csvRated).toContain("1800");
  });
});

describe("M3 migration", () => {
  it("preserves legacy demo fixtures and real orders during migration", () => {
    const seed = seedState();
    const m2 = {
      ...seed,
      schemaVersion: undefined,
      riders: undefined,
      currentRiderId: undefined,
      settings: { acceptTimeoutMinutes: 15 },
      orders: seed.orders.filter((o) => o.status === "pending").map((o) => ({ ...o, isDemo: false })),
      shops: seed.shops,
    } as unknown as Parameters<typeof migrateState>[0];
    const migrated = migrateState(m2);
    expect(migrated.schemaVersion).toBe(11);
    expect(migrated.settings.acceptTimeoutMinutes).toBe(15); // preserved
    expect(migrated.settings.commissionPercent).toBeNull();
    expect(migrated.riders).toHaveLength(seed.riders.length);
    expect(migrated.riders.some((r) => r.isDemo)).toBe(true);
    expect(migrated.orders.some((o) => o.isDemo)).toBe(true); // M3 adds its labelled demo examples once.
    expect(migrated.orders.some((o) => !o.isDemo && o.status === "pending")).toBe(true); // legacy order retained.

    // Re-running migration is idempotent and does not recreate records removed by the user.
    const afterDelete = { ...migrated, riders: [], orders: [] };
    const again = migrateState(afterDelete);
    expect(again.riders).toHaveLength(0);
    expect(again.orders).toHaveLength(0);
  });
});
