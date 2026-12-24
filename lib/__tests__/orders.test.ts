import { describe, expect, it } from "vitest";
import { addToCart, clearCart } from "../logic";
import { applyOrderActionToOrders } from "../order-action-logic";
import {
  applyAutoCancel, canTransition, createOrder, filterOrders, isOverdue,
  isValidMyanmarPhone, normalizePhone, reorderToCart, mutateOrder, replaceOrder, transitionOrder, findUniqueOrder,
} from "../order-logic";
import { demoSeedState as seedState } from "../seed";

const seed = seedState();
const shop = seed.shops[0]; // ရွှေတောင်, prep 15, open
const ward = seed.wards[0]; // fee 1000, 20 min
const chicken = seed.items.find((i) => i.id === "item-rice-chicken")!;
const pork = seed.items.find((i) => i.id === "item-pork")!;
const salad = seed.items.find((i) => i.id === "item-salad")!; // sold out
const NOW = new Date("2026-12-19T10:00:00").getTime();

function cartWithChicken() {
  let cart = addToCart(clearCart(), shop, chicken, 2, "အစပ်များ").cart;
  cart = addToCart(cart, shop, pork, 1).cart;
  return cart;
}

function makeOrder(overrides: Partial<Parameters<typeof createOrder>[0]> = {}) {
  return createOrder({
    cart: cartWithChicken(),
    items: seed.items,
    shop,
    ward,
    input: {
      customerName: "မောင်မောင်",
      phone: "09 123 456 789",
      address: "လမ်းမ၊ အိမ်နံပါတ် ၁၂",
      landmark: "ဈေးအနီး",
      note: "",
      paymentMethod: "cod",
    },
    acceptTimeoutMinutes: 10,
    existingOrderCount: 2,
    now: NOW,
    ...overrides,
  });
}

describe("phone", () => {
  it("normalises +95, spaces and Burmese digits", () => {
    expect(normalizePhone("+95 9 123 456 789")).toBe("09123456789");
    expect(normalizePhone("၀၉၁၂၃၄၅၆၇၈၉")).toBe("09123456789");
    expect(isValidMyanmarPhone("09123456789")).toBe(true);
    expect(isValidMyanmarPhone("08123456789")).toBe(false);
    expect(isValidMyanmarPhone("09123")).toBe(false);
    expect(isValidMyanmarPhone("")).toBe(false);
  });
});

describe("createOrder", () => {
  it("snapshots items, totals, fee, ETA deadline and accept deadline", () => {
    const r = makeOrder();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const o = r.order;
    expect(o.code).toBe("SMH-20261219-003");
    expect(o.status).toBe("pending");
    expect(o.items).toHaveLength(2);
    expect(o.items[0]).toMatchObject({ name: chicken.name, option: "အစပ်များ", unitPrice: 4500, qty: 2 });
    expect(o.subtotal).toBe(4500 * 2 + 5000);
    expect(o.deliveryFee).toBe(1000);
    expect(o.total).toBe(15000);
    expect(o.etaMinutes).toBe(35); // prep 15 + ward 20
    expect(o.etaDeadline).toBe(NOW + 35 * 60_000);
    expect(o.acceptDeadline).toBe(NOW + 10 * 60_000);
    expect(o.phone).toBe("09123456789");
    // Snapshot does not change when the menu price later changes.
    chicken.price = 9999;
    expect(o.items[0].unitPrice).toBe(4500);
    chicken.price = 4500;
  });

  it("rejects placeholder or malformed delivery wards", () => {
    expect(makeOrder({ ward: { ...ward, id: "" } })).toMatchObject({ ok: false, reason: "invalid-ward" });
    expect(makeOrder({ ward: { ...ward, name: " " } })).toMatchObject({ ok: false, reason: "invalid-ward" });
    expect(makeOrder({ ward: { ...ward, deliveryFee: -1 } })).toMatchObject({ ok: false, reason: "invalid-ward" });
    expect(makeOrder({ ward: { ...ward, deliveryMinutes: 1.5 } })).toMatchObject({ ok: false, reason: "invalid-ward" });
    expect(makeOrder({ ward: { ...ward, deliveryMinutes: Number.NaN } })).toMatchObject({ ok: false, reason: "invalid-ward" });
  });

  it("rejects corrupted shop preparation and minimum-order values", () => {
    expect(makeOrder({ shop: { ...shop, prepMinutes: -1 } })).toMatchObject({ ok: false, reason: "invalid-shop" });
    expect(makeOrder({ shop: { ...shop, prepMinutes: Number.NaN } })).toMatchObject({ ok: false, reason: "invalid-shop" });
    expect(makeOrder({ shop: { ...shop, minOrder: -1 } })).toMatchObject({ ok: false, reason: "invalid-shop" });
  });

  it("rejects corrupted persisted cart entries without throwing", () => {
    const cart = cartWithChicken();
    expect(makeOrder({ cart: { ...cart, lines: [null as never] } }))
      .toMatchObject({ ok: false, reason: "invalid-cart" });
    expect(makeOrder({ cart: { ...cart, lines: [{ ...cart.lines[0], note: 42 as never }] } }))
      .toMatchObject({ ok: false, reason: "invalid-cart" });
    expect(makeOrder({ items: [{ ...chicken, options: {} as never }, pork] }))
      .toMatchObject({ ok: false, reason: "invalid-cart" });
  });

  it("rejects malformed option prices at order creation", () => {
    const invalidPrices: unknown[] = [-1, Number.NaN, Number.POSITIVE_INFINITY, 1.5, "500"];
    for (const price of invalidPrices) {
      const malformedChicken = {
        ...chicken,
        optionPrices: { "အစပ်များ": price },
      } as typeof chicken;
      expect(makeOrder({ items: [malformedChicken, pork] }))
        .toMatchObject({ ok: false, reason: "invalid-cart" });
    }
  });

  it("rejects corrupted shop schedule and closed-day values", () => {
    expect(makeOrder({ shop: { ...shop, openTime: 9 as never, closeTime: "21:00" } }))
      .toMatchObject({ ok: false, reason: "invalid-shop" });
    expect(makeOrder({ shop: { ...shop, openTime: "09:00" as never, closeTime: undefined } }))
      .toMatchObject({ ok: false, reason: "invalid-shop" });
    expect(makeOrder({ shop: { ...shop, closedDays: {} as never } }))
      .toMatchObject({ ok: false, reason: "invalid-shop" });
    expect(makeOrder({ now: Number.NaN }))
      .toMatchObject({ ok: false, reason: "invalid-shop" });
  });

  it("rejects invalid order sequence and acceptance timeout configuration", () => {
    expect(makeOrder({ existingOrderCount: -1 })).toMatchObject({ ok: false, reason: "invalid-input" });
    expect(makeOrder({ existingOrderCount: Number.MAX_SAFE_INTEGER })).toMatchObject({ ok: false, reason: "invalid-input" });
    expect(makeOrder({ acceptTimeoutMinutes: Number.NaN })).toMatchObject({ ok: false, reason: "invalid-input" });
    expect(makeOrder({ acceptTimeoutMinutes: Number.POSITIVE_INFINITY })).toMatchObject({ ok: false, reason: "invalid-input" });
    expect(makeOrder({ acceptTimeoutMinutes: -1 })).toMatchObject({ ok: false, reason: "invalid-input" });
  });

  it("rejects order deadlines outside the supported Date range", () => {
    expect(makeOrder({ now: 8_640_000_000_000_000 - 1_000 }))
      .toMatchObject({ ok: false, reason: "invalid-input" });
    expect(makeOrder({ now: Number.MAX_SAFE_INTEGER }))
      .toMatchObject({ ok: false, reason: "invalid-shop" });
  });

  it("rejects malformed checkout fields and unsupported payment methods", () => {
    const base = { customerName: "မောင်မောင်", phone: "09123456789", address: "လမ်းမ", landmark: "", note: "", paymentMethod: "cod" as const };
    expect(makeOrder({ input: { ...base, paymentMethod: "cash" as never } }))
      .toMatchObject({ ok: false, reason: "invalid-input" });
    expect(makeOrder({ input: { ...base, landmark: undefined as never } }))
      .toMatchObject({ ok: false, reason: "invalid-input" });
  });

  it("rejects empty cart, bad phone, missing name/address, sold-out line", () => {
    expect(makeOrder({ cart: clearCart() })).toMatchObject({ ok: false, reason: "empty-cart" });
    const bad = makeOrder();
    expect(bad.ok).toBe(true);
    expect(
      makeOrder({ input: { customerName: "x", phone: "123", address: "y", landmark: "", note: "", paymentMethod: "cod" } }),
    ).toMatchObject({ ok: false, reason: "invalid-phone" });
    expect(
      makeOrder({ input: { customerName: " ", phone: "09123456789", address: "y", landmark: "", note: "", paymentMethod: "cod" } }),
    ).toMatchObject({ ok: false, reason: "missing-name" });
    expect(
      makeOrder({ input: { customerName: "x", phone: "09123456789", address: " ", landmark: "", note: "", paymentMethod: "cod" } }),
    ).toMatchObject({ ok: false, reason: "missing-address" });
    const soldOutCart = { shopId: shop.id, lines: [{ itemId: salad.id, qty: 1 }] };
    expect(makeOrder({ cart: soldOutCart })).toMatchObject({ ok: false, reason: "sold-out" });
  });
});

describe("transitions", () => {
  it("walks pending -> accepted -> preparing -> ready with history", () => {
    const r = makeOrder();
    if (!r.ok) throw new Error("order");
    let o = r.order;
    for (const action of ["accept", "preparing", "ready"] as const) {
      const t = transitionOrder(o, action, NOW + 60_000);
      expect(t.ok).toBe(true);
      o = t.order;
    }
    expect(o.status).toBe("ready");
    expect(o.history.map((h) => h.status)).toEqual(["pending", "accepted", "preparing", "ready"]);
  });

  it("rejects invalid transitions and customer cancel after acceptance", () => {
    const r = makeOrder();
    if (!r.ok) throw new Error("order");
    expect(canTransition(r.order, "ready")).toBe(false);
    expect(transitionOrder(r.order, "preparing", NOW).ok).toBe(false);
    const accepted = transitionOrder(r.order, "accept", NOW).order;
    expect(canTransition(accepted, "cancel")).toBe(false);
    expect(canTransition(accepted, "reject")).toBe(false);
    const cancelled = transitionOrder(r.order, "cancel", NOW, "မလိုတော့ပါ");
    expect(cancelled.ok).toBe(true);
    expect(cancelled.order.endReason).toBe("မလိုတော့ပါ");
    expect(transitionOrder(cancelled.order, "accept", NOW).ok).toBe(false);
  });

  it("rejects invalid transition timestamps without mutating the order", () => {
    const r = makeOrder();
    if (!r.ok) throw new Error("order");
    for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY, -1, Number.MAX_SAFE_INTEGER + 1, 8_640_000_000_000_001]) {
      const result = transitionOrder(r.order, "accept", invalid);
      expect(result).toEqual({ ok: false, reason: "invalid-timestamp", order: r.order });
    }
    expect(transitionOrder(r.order, "accept", 0).ok).toBe(true);
  });

  it("reject keeps the reason", () => {
    const r = makeOrder();
    if (!r.ok) throw new Error("order");
    const t = transitionOrder(r.order, "reject", NOW, "ပစ္စည်းကုန်နေပါတယ်");
    expect(t.order.status).toBe("rejected");
    expect(t.order.endReason).toBe("ပစ္စည်းကုန်နေပါတယ်");
  });
});

describe("auto-cancel and overdue", () => {
  it("cancels pending orders past the accept deadline only", () => {
    const r = makeOrder();
    if (!r.ok) throw new Error("order");
    const before = applyAutoCancel([r.order], NOW + 9 * 60_000);
    expect(before.timedOut).toHaveLength(0);
    expect(before.orders[0].status).toBe("pending");
    const after = applyAutoCancel([r.order], NOW + 11 * 60_000);
    expect(after.timedOut).toHaveLength(1);
    expect(after.orders[0].status).toBe("cancelled");
    expect(after.orders[0].endReason).toContain("အလိုအလျောက်");
    // Re-running the timeout pass must not emit the same cancellation again.
    const repeated = applyAutoCancel(after.orders, NOW + 12 * 60_000);
    expect(repeated.timedOut).toHaveLength(0);
    expect(repeated.orders).toEqual(after.orders);
    const accepted = transitionOrder(r.order, "accept", NOW).order;
    expect(applyAutoCancel([accepted], NOW + 60 * 60_000).timedOut).toHaveLength(0);
  });

  it("fails closed on invalid timestamps, malformed deadlines and ambiguous identities", () => {
    const r = makeOrder();
    if (!r.ok) throw new Error("order");
    const original = [r.order];
    for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY, -1, Number.MAX_SAFE_INTEGER + 1, 8_640_000_000_000_001]) {
      const result = applyAutoCancel(original, invalid);
      expect(result.orders).toBe(original);
      expect(result.timedOut).toEqual([]);
    }
    const duplicate = { ...r.order, code: "SMH-DUP" };
    expect(applyAutoCancel([r.order, duplicate], NOW + 60 * 60_000).timedOut).toEqual([]);
    const badDeadline = { ...r.order, acceptDeadline: Number.NaN };
    expect(applyAutoCancel([badDeadline], NOW + 60 * 60_000).timedOut).toEqual([]);
    const badHistory = { ...r.order, history: null as never };
    expect(applyAutoCancel([badHistory], NOW + 60 * 60_000).timedOut).toEqual([]);
  });

  it("overdue while active (incl. ready/assigned/on-the-way) and past ETA", () => {
    const r = makeOrder();
    if (!r.ok) throw new Error("order");
    expect(isOverdue(r.order, NOW + 34 * 60_000)).toBe(false);
    expect(isOverdue(r.order, NOW + 36 * 60_000)).toBe(true);
    // M3: ready-unassigned past ETA is overdue too (customer still waiting).
    const ready = transitionOrder(transitionOrder(r.order, "accept", NOW).order, "ready", NOW).order;
    expect(isOverdue(ready, NOW + 90 * 60_000)).toBe(true);
    const delivered = { ...ready, status: "delivered" as const, deliveredAt: NOW + 90 * 60_000 };
    expect(isOverdue(delivered, NOW + 120 * 60_000)).toBe(false);
    for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY, -1, Number.MAX_SAFE_INTEGER + 1, 8_640_000_000_000_001]) {
      expect(isOverdue(r.order, invalid)).toBe(false);
    }
    expect(isOverdue({ ...r.order, etaDeadline: Number.NaN }, NOW + 60 * 60_000)).toBe(false);
  });
});

describe("reorder", () => {
  it("re-adds available items and skips sold-out ones by name", () => {
    const r = makeOrder();
    if (!r.ok) throw new Error("order");
    const order = {
      ...r.order,
      items: [...r.order.items, { itemId: salad.id, name: salad.name, unitPrice: salad.price, qty: 1 }],
    };
    const res = reorderToCart(order, clearCart(), seed.shops, seed.items);
    expect(res.ok).toBe(true);
    expect(res.added).toBe(3);
    expect(res.skipped).toEqual([salad.name]);
    expect(res.cart.shopId).toBe(shop.id);
  });

  it("skips an item when its historical option is no longer available instead of silently downgrading", () => {
    const r = makeOrder();
    if (!r.ok) throw new Error("order");
    const changed = { ...r.order, items: r.order.items.map((line, index) => index === 0 ? { ...line, option: "removed-option" } : line) };
    const res = reorderToCart(changed, clearCart(), seed.shops, seed.items);
    expect(res.ok).toBe(true);
    expect(res.added).toBe(1);
    expect(res.skipped).toContain(chicken.name);
    expect(res.cart.lines.some((line) => line.itemId === chicken.id)).toBe(false);
  });

  it("blocks reorder into another shop's cart and closed shops", () => {
    const r = makeOrder();
    if (!r.ok) throw new Error("order");
    const otherShop = seed.shops[1];
    const otherItem = seed.items.find((i) => i.shopId === otherShop.id && i.isAvailable)!;
    const cart = addToCart(clearCart(), otherShop, otherItem, 1).cart;
    expect(reorderToCart(r.order, cart, seed.shops, seed.items)).toMatchObject({ ok: false, reason: "other-shop" });
    const closedShops = seed.shops.map((s) => (s.id === shop.id ? { ...s, isOpen: false } : s));
    expect(reorderToCart(r.order, clearCart(), closedShops, seed.items)).toMatchObject({ ok: false, reason: "shop-closed" });
  });
});

describe("filterOrders", () => {
  it("filters by status, ward, shop, overdue and search", () => {
    const r = makeOrder();
    if (!r.ok) throw new Error("order");
    const orders = [r.order, ...seed.orders];
    expect(filterOrders(orders, { status: "pending" }, NOW).every((o) => o.status === "pending")).toBe(true);
    expect(filterOrders(orders, { wardId: "ward-2" }, NOW).every((o) => o.wardId === "ward-2")).toBe(true);
    expect(filterOrders(orders, { shopId: shop.id }, NOW).every((o) => o.shopId === shop.id)).toBe(true);
    expect(filterOrders(orders, { query: r.order.code }, NOW)).toHaveLength(1);
    expect(filterOrders(orders, { query: "09123456789" }, NOW).length).toBeGreaterThanOrEqual(1);
    expect(filterOrders(orders, { status: "overdue" }, NOW + 90 * 60_000).length).toBeGreaterThanOrEqual(1);
    expect(filterOrders([r.order], { status: "overdue" }, NOW)).toHaveLength(0);
  });

  it("seed has labelled demo orders incl. ready-unassigned and assigned", () => {
    expect(seed.orders).toHaveLength(4);
    expect(seed.orders.every((o) => o.isDemo)).toBe(true);
    expect(seed.orders.map((o) => o.status).sort()).toEqual(["assigned", "pending", "preparing", "ready"]);
    expect(seed.settings.acceptTimeoutMinutes).toBe(10);
    expect(seed.settings.commissionPercent).toBeNull();
    expect(seed.riders).toHaveLength(3);
    expect(seed.riders.every((r) => r.isDemo)).toBe(true);
  });
});


describe("unique order identity lookup", () => {
  it("returns only one exact order/shop match and fails closed on collisions", () => {
    const first = makeOrder();
    if (!first.ok) throw new Error("order");
    const sameIdOtherShop = { ...first.order, shopId: "other-shop" };
    expect(findUniqueOrder([first.order, sameIdOtherShop], first.order.id, first.order.shopId)).toEqual(first.order);
    expect(findUniqueOrder([first.order, { ...first.order }], first.order.id, first.order.shopId)).toBeUndefined();
    expect(findUniqueOrder([first.order], first.order.id, "missing-shop")).toBeUndefined();
    expect(findUniqueOrder([first.order], "", first.order.shopId)).toBeUndefined();
  });
});

describe("tenant-scoped order replacement", () => {
  it("replaces only the matching shop order when IDs collide across shops", () => {
    const first = makeOrder();
    if (!first.ok) throw new Error("order");
    const otherShop = { ...first.order, shopId: "another-shop", status: "pending" as const };
    const next = { ...first.order, status: "accepted" as const };
    const replaced = replaceOrder([otherShop, first.order], next);
    expect(replaced[0]).toBe(otherShop);
    expect(replaced[1]).toBe(next);
  });

  it("does not mutate when the tenant-scoped order identity is duplicated", () => {
    const first = makeOrder();
    if (!first.ok) throw new Error("order");
    const duplicate = { ...first.order, code: "SMH-DUP" };
    const orders = [first.order, duplicate];
    const replaced = replaceOrder(orders, { ...first.order, status: "accepted" });
    expect(replaced).toBe(orders);
    expect(replaced[0].status).toBe("pending");
    expect(replaced[1].status).toBe("pending");
  });

  it("does not replace an order from another shop", () => {
    const first = makeOrder();
    if (!first.ok) throw new Error("order");
    const orders = [first.order];
    const replaced = replaceOrder(orders, { ...first.order, shopId: "another-shop", status: "accepted" });
    expect(replaced).toBe(orders);
    expect(replaced[0].status).toBe("pending");
  });
});

describe("latest-state tenant-scoped order mutations", () => {
  it("applies an action to the latest order and preserves intervening history and notes", () => {
    const created = makeOrder();
    if (!created.ok) throw new Error("order");
    const latest = {
      ...created.order,
      riderNotes: [{ at: NOW + 1, text: "arrived" }],
      history: [...created.order.history, { status: "accepted" as const, at: NOW + 1 }],
      status: "accepted" as const,
    };
    const result = mutateOrder([latest], created.order.id, created.order.shopId, (current) => ({
      ...current,
      riderNotes: [...(current.riderNotes ?? []), { at: NOW + 2, text: "customer called" }],
    }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.orders[0].status).toBe("accepted");
    expect(result.orders[0].history).toEqual(latest.history);
    expect(result.orders[0].riderNotes).toEqual([
      { at: NOW + 1, text: "arrived" },
      { at: NOW + 2, text: "customer called" },
    ]);
  });

  it("rejects missing, duplicate, cross-shop, and invalid mutations without changing state", () => {
    const created = makeOrder();
    if (!created.ok) throw new Error("order");
    const duplicate = { ...created.order, code: "SMH-DUP" };
    const same = [created.order, duplicate];
    const update = (current: typeof created.order) => ({ ...current, status: "accepted" as const });
    expect(mutateOrder([], created.order.id, created.order.shopId, update)).toMatchObject({ ok: false, reason: "not-found", orders: [] });
    expect(mutateOrder(same, created.order.id, created.order.shopId, update)).toMatchObject({ ok: false, reason: "ambiguous", orders: same });
    expect(mutateOrder([created.order], created.order.id, "other-shop", update)).toMatchObject({ ok: false, reason: "not-found", orders: [created.order] });
    expect(mutateOrder([created.order], created.order.id, created.order.shopId, () => null)).toMatchObject({ ok: false, reason: "rejected", orders: [created.order] });
  });

  it("rejects an updater that attempts to change the tenant-scoped identity", () => {
    const created = makeOrder();
    if (!created.ok) throw new Error("order");
    const result = mutateOrder([created.order], created.order.id, created.order.shopId, (current) => ({
      ...current, shopId: "other-shop",
    }));
    expect(result).toMatchObject({ ok: false, reason: "rejected" });
    expect(result.orders[0]).toBe(created.order);
  });
});

describe("latest-state order actions", () => {
  it("does not accept an order after auto-cancel has committed", () => {
    const created = makeOrder();
    if (!created.ok) throw new Error("order");
    const timedOut = applyAutoCancel([created.order], created.order.acceptDeadline + 1);
    const applied = applyOrderActionToOrders(timedOut.orders, {
      orderId: created.order.id, shopId: shop.id, action: "accept",
    }, created.order.acceptDeadline + 2);
    expect(applied.result).toEqual({ ok: false, reason: "invalid-transition" });
    expect(applied.orders).toBe(timedOut.orders);
    expect(applied.orders[0].status).toBe("cancelled");
    expect(applied.orders[0].history.map((event) => event.status)).toEqual(["pending", "cancelled"]);
  });

  it("accepts before the deadline and prevents a later auto-cancel", () => {
    const created = makeOrder();
    if (!created.ok) throw new Error("order");
    const applied = applyOrderActionToOrders([created.order], {
      orderId: created.order.id, shopId: shop.id, action: "accept", prepExtraMinutes: 5,
    }, created.order.acceptDeadline);
    expect(applied.result.ok).toBe(true);
    expect(applied.orders[0].status).toBe("accepted");
    expect(applied.orders[0].prepExtraMinutes).toBe(5);
    expect(applyAutoCancel(applied.orders, created.order.acceptDeadline + 60_000).timedOut).toHaveLength(0);
  });

  it("rejects an accept action after the deadline even before the timer runs", () => {
    const created = makeOrder();
    if (!created.ok) throw new Error("order");
    const applied = applyOrderActionToOrders([created.order], {
      orderId: created.order.id, shopId: shop.id, action: "accept",
    }, created.order.acceptDeadline + 1);
    expect(applied.result).toEqual({ ok: false, reason: "accept-deadline-expired" });
    expect(applied.orders).toBeDefined();
    expect(applied.orders[0]).toBe(created.order);
  });

  it("rejects customer cancellation after shop acceptance", () => {
    const created = makeOrder();
    if (!created.ok) throw new Error("order");
    const accepted = applyOrderActionToOrders([created.order], {
      orderId: created.order.id, shopId: shop.id, action: "accept",
    }, NOW);
    const cancelled = applyOrderActionToOrders(accepted.orders, {
      orderId: created.order.id, shopId: shop.id, action: "cancel", reason: "Customer cancel",
    }, NOW + 1);
    expect(cancelled.result).toEqual({ ok: false, reason: "invalid-transition" });
    expect(cancelled.orders[0].status).toBe("accepted");
  });

  it("fails safely for missing orders and preserves unrelated orders", () => {
    const created = makeOrder();
    if (!created.ok) throw new Error("order");
    const unrelated = { ...created.order, id: "unrelated-order", code: "SMH-OTHER" };
    const before = [created.order, unrelated];
    const missing = applyOrderActionToOrders(before, {
      orderId: "missing-order", shopId: shop.id, action: "accept",
    }, NOW);
    expect(missing.result).toEqual({ ok: false, reason: "not-found" });
    expect(missing.orders).toBe(before);

    const applied = applyOrderActionToOrders(before, {
      orderId: created.order.id, shopId: shop.id, action: "accept",
    }, NOW);
    expect(applied.result.ok).toBe(true);
    expect(applied.orders[1]).toBe(unrelated);
    expect(applied.orders[0].status).toBe("accepted");
  });
});
