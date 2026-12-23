import { describe, expect, it } from "vitest";
import type { MenuItem, Order, Shop } from "../types";
import { cartTotals, isShopOpenNow, shopOpenState, unitPriceWithOption } from "../logic";
import { createOrder } from "../order-logic";
import { applyOrderActionToOrders } from "../order-action-logic";
import {
  acceptSecondsLeft, acceptWithPrep, addCategory, buildOptions,
  bulkSetAvailable, deleteCategory, duplicateItem, filterMenuItems,
  deleteShopMenuItem, findOwnerOrder, formatCountdown, groupOwnerOrders, listCategories, moveCategory,
  orderSummaryText, ownerSettlement, ownerTodaySummary, renameCategory,
  salesByDay, topItems, patchShopMenuItem, replaceShopMenuItemIfUnchanged, upsertOwnerShop, upsertShopMenuItem, isValidShopWard,
} from "../owner-logic";
import { migrateState } from "../store";
import { demoSeedState as seedState } from "../seed";

const shop: Shop = {
  id: "s1", name: "ဆိုင်", wardId: "w1", category: "မြန်မာစာ",
  description: "", prepMinutes: 15, isOpen: true,
};
const item: MenuItem = {
  id: "i1", shopId: "s1", name: "ထမင်းဟင်း", price: 4500,
  category: "ထမင်းဟင်း", description: "", isAvailable: true,
  options: ["ပုံမှန်", "အကြီး"], optionPrices: { "အကြီး": 1500 },
};

function order(patch: Partial<Order>): Order {
  const now = Date.now();
  return {
    id: "o1", code: "SMH-1", shopId: "s1", shopName: "ဆိုင်",
    customerName: "A", phone: "09123456789", wardId: "w1", wardName: "ရပ်ကွက် (၁)",
    address: "လမ်း ၁", landmark: "", note: "", paymentMethod: "cod",
    items: [{ itemId: "i1", name: "ထမင်းဟင်း", unitPrice: 4500, qty: 2 }],
    subtotal: 9000, deliveryFee: 1000, total: 10000, etaMinutes: 35,
    placedAt: now, etaDeadline: now + 35 * 60000,
    acceptDeadline: now + 10 * 60000, status: "pending",
    history: [{ status: "pending", at: now }],
    ...patch,
  };
}


describe("shop Ward reference validation", () => {
  const wards = [{ id: "w1" }, { id: "w2" }];
  it("accepts only a non-empty ID that still exists", () => {
    expect(isValidShopWard("w1", wards)).toBe(true);
    expect(isValidShopWard("deleted-ward", wards)).toBe(false);
    expect(isValidShopWard("", wards)).toBe(false);
    expect(isValidShopWard("w1", [])).toBe(false);
  });
});

/* ------------------------------ opening hours ------------------------------ */

describe("shopOpenState", () => {
  const at = (h: number, m = 0, day = 5) => new Date(2026, 11, 18 + (day - 5), h, m).getTime();
  // 2026-12-18 is a Friday (day 5).
  it("manual toggle is the master switch", () => {
    expect(shopOpenState({ ...shop, isOpen: false }, at(12))).toEqual({ open: false, reason: "manual" });
    expect(isShopOpenNow(shop, at(12))).toBe(true);
  });
  it("inside / outside a normal window", () => {
    const s = { ...shop, openTime: "09:00", closeTime: "21:00" };
    expect(isShopOpenNow(s, at(9))).toBe(true);
    expect(isShopOpenNow(s, at(20, 59))).toBe(true);
    expect(shopOpenState(s, at(21))).toEqual({ open: false, reason: "outside-hours" });
    expect(isShopOpenNow(s, at(8, 59))).toBe(false);
  });
  it("overnight window 17:00–02:00", () => {
    const s = { ...shop, openTime: "17:00", closeTime: "02:00" };
    expect(isShopOpenNow(s, at(23))).toBe(true);
    expect(isShopOpenNow(s, at(1, 30))).toBe(true);
    expect(isShopOpenNow(s, at(3))).toBe(false);
    expect(isShopOpenNow(s, at(16))).toBe(false);
  });
  it("closed weekday blocks that day; overnight small hours belong to yesterday", () => {
    const s = { ...shop, openTime: "17:00", closeTime: "02:00", closedDays: [5] }; // Friday closed
    expect(shopOpenState(s, at(18, 0, 5))).toEqual({ open: false, reason: "closed-day" });
    // Saturday 01:00 is Friday's session → still closed
    expect(isShopOpenNow(s, new Date(2026, 11, 19, 1, 0).getTime())).toBe(false);
    // Saturday evening is fine
    expect(isShopOpenNow(s, new Date(2026, 11, 19, 18, 0).getTime())).toBe(true);
    // Thursday evening session runs into Friday 01:00 → open
    expect(isShopOpenNow(s, new Date(2026, 11, 18, 1, 0).getTime())).toBe(true);
  });
  it("no hours set = manual only (existing shops unchanged)", () => {
    expect(isShopOpenNow(shop, at(3))).toBe(true);
    expect(isShopOpenNow({ ...shop, openTime: "09:00" }, at(3))).toBe(true);
  });
});

/* ------------------------------ options price ------------------------------ */

describe("option prices", () => {
  it("unit price adds the delta only for that option", () => {
    expect(unitPriceWithOption(item, "အကြီး")).toBe(6000);
    expect(unitPriceWithOption(item, "ပုံမှန်")).toBe(4500);
    expect(unitPriceWithOption(item)).toBe(4500);
    expect(unitPriceWithOption(item, "မရှိတဲ့")).toBe(4500);
  });
  it("cart totals include option deltas", () => {
    const totals = cartTotals(
      { shopId: "s1", lines: [{ itemId: "i1", option: "အကြီး", qty: 2 }] },
      [item], shop, { id: "w1", name: "ရပ်ကွက် (၁)", deliveryFee: 1000, deliveryMinutes: 20 },
    );
    expect(totals.subtotal).toBe(12000);
    expect(totals.total).toBe(13000);
  });
  it("buildOptions trims, drops blanks, guards duplicates/negatives", () => {
    expect(buildOptions([{ name: " အစပ်များ ", delta: 0 }, { name: "", delta: 500 }]))
      .toEqual({ ok: true, options: ["အစပ်များ"], optionPrices: {} });
    expect(buildOptions([{ name: "အကြီး", delta: 1500 }]))
      .toEqual({ ok: true, options: ["အကြီး"], optionPrices: { "အကြီး": 1500 } });
    expect(buildOptions([{ name: "a", delta: 0 }, { name: "a", delta: 0 }]))
      .toEqual({ ok: false, reason: "duplicate" });
    expect(buildOptions([{ name: "a", delta: -100 }]))
      .toEqual({ ok: false, reason: "negative" });
    expect(buildOptions([{ name: "a", delta: 1.5 }]))
      .toEqual({ ok: false, reason: "invalid-delta" });
    expect(buildOptions([{ name: "a", delta: Number.MAX_VALUE }]))
      .toEqual({ ok: false, reason: "invalid-delta" });
  });
  it("createOrder snapshots the option-priced unit price", () => {
    const r = createOrder({
      cart: { shopId: "s1", lines: [{ itemId: "i1", option: "အကြီး", qty: 1 }] },
      items: [item], shop,
      ward: { id: "w1", name: "ရပ်ကွက် (၁)", deliveryFee: 1000, deliveryMinutes: 20 },
      input: { customerName: "A", phone: "09123456789", address: "လမ်း", landmark: "", note: "", paymentMethod: "cod" },
      acceptTimeoutMinutes: 10, existingOrderCount: 0,
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.order.items[0].unitPrice).toBe(6000);
      expect(r.order.subtotal).toBe(6000);
    }
  });
  it("createOrder enforces the shop minimum order", () => {
    const r = createOrder({
      cart: { shopId: "s1", lines: [{ itemId: "i1", qty: 1 }] },
      items: [item], shop: { ...shop, minOrder: 5000 },
      ward: { id: "w1", name: "ရပ်ကွက် (၁)", deliveryFee: 1000, deliveryMinutes: 20 },
      input: { customerName: "A", phone: "09123456789", address: "လမ်း", landmark: "", note: "", paymentMethod: "cod" },
      acceptTimeoutMinutes: 10, existingOrderCount: 0,
    });
    expect(r).toEqual({ ok: false, reason: "below-minimum" });
  });
});

/* ------------------------------ categories ------------------------------ */

describe("menu categories", () => {
  const items: MenuItem[] = [
    item,
    { ...item, id: "i2", name: "လက်ဖက်သုပ်", category: "အသုပ်" },
    { ...item, id: "i3", shopId: "other", category: "တခြား" },
  ];
  it("listCategories: saved order first, then item categories, own shop only", () => {
    expect(listCategories({ ...shop, menuCategories: ["အချိုပွဲ", "ထမင်းဟင်း"] }, items))
      .toEqual(["အချိုပွဲ", "ထမင်းဟင်း", "အသုပ်"]);
    expect(listCategories(shop, items)).toEqual(["ထမင်းဟင်း", "အသုပ်"]);
  });
  it("addCategory guards empty/duplicate", () => {
    expect(addCategory(shop, items, "  ").ok).toBe(false);
    expect(addCategory(shop, items, "အသုပ်")).toMatchObject({ ok: false, reason: "duplicate" });
    const r = addCategory(shop, items, "အချိုပွဲ");
    expect(r.ok && r.shop.menuCategories).toEqual(["ထမင်းဟင်း", "အသုပ်", "အချိုပွဲ"]);
  });
  it("renameCategory renames saved order and items", () => {
    const r = renameCategory(shop, items, "အသုပ်", "အသုပ်စုံ");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.shop.menuCategories).toEqual(["ထမင်းဟင်း", "အသုပ်စုံ"]);
      expect(r.items.find((i) => i.id === "i2")?.category).toBe("အသုပ်စုံ");
      expect(r.items.find((i) => i.id === "i3")?.category).toBe("တခြား");
    }
    expect(renameCategory(shop, items, "အသုပ်", "ထမင်းဟင်း"))
      .toMatchObject({ ok: false, reason: "duplicate" });
  });
  it("rename/delete match legacy category values with surrounding whitespace", () => {
    const legacyItems = [
      { ...item, id: "legacy", category: " အသုပ် " },
    ];
    const renamed = renameCategory(shop, legacyItems, "အသုပ်", "အသုပ်စုံ");
    expect(renamed.ok).toBe(true);
    if (renamed.ok) expect(renamed.items[0].category).toBe("အသုပ်စုံ");
    expect(deleteCategory(shop, legacyItems, "အသုပ်"))
      .toMatchObject({ ok: false, reason: "in-use" });
  });
  it("deleteCategory is guarded while items use it", () => {
    expect(deleteCategory(shop, items, "အသုပ်")).toMatchObject({ ok: false, reason: "in-use" });
    const withEmpty = { ...shop, menuCategories: ["ထမင်းဟင်း", "အသုပ်", "အချိုပွဲ"] };
    const r = deleteCategory(withEmpty, items, "အချိုပွဲ");
    expect(r.ok && r.shop.menuCategories).toEqual(["ထမင်းဟင်း", "အသုပ်"]);
  });
  it("moveCategory swaps neighbours and stops at the ends", () => {
    const s = { ...shop, menuCategories: ["က", "ခ", "ဂ"] };
    expect(moveCategory(s, [], "ခ", -1).menuCategories).toEqual(["ခ", "က", "ဂ"]);
    expect(moveCategory(s, [], "ခ", 1).menuCategories).toEqual(["က", "ဂ", "ခ"]);
    expect(moveCategory(s, [], "က", -1).menuCategories).toEqual(["က", "ခ", "ဂ"]);
  });
});

/* ------------------------------ menu items ------------------------------ */

describe("menu item helpers", () => {
  it("duplicateItem copies options/prices, new id, not demo", () => {
    const copy = duplicateItem({ ...item, isDemo: true }, "i-copy");
    expect(copy.id).toBe("i-copy");
    expect(copy.name).toContain("မိတ္တူ");
    expect(copy.optionPrices).toEqual({ "အကြီး": 1500 });
    expect(copy.isDemo).toBeUndefined();
    copy.options!.push("x");
    expect(item.options).not.toContain("x");
  });
  it("bulkSetAvailable touches only own shop (and category)", () => {
    const items = [item, { ...item, id: "i2", category: "အသုပ်" }, { ...item, id: "i3", shopId: "other" }];
    const all = bulkSetAvailable(items, "s1", false);
    expect(all.map((i) => i.isAvailable)).toEqual([false, false, true]);
    const one = bulkSetAvailable(items, "s1", false, "အသုပ်");
    expect(one.map((i) => i.isAvailable)).toEqual([true, false, true]);
  });
  it("bulk availability and category filtering normalize legacy category whitespace", () => {
    const legacy = { ...item, category: " အသုပ် " };
    expect(bulkSetAvailable([legacy], "s1", false, "အသုပ်")[0].isAvailable).toBe(false);
    expect(filterMenuItems([legacy], "s1", "", "အသုပ်")).toEqual([legacy]);
  });
  it("filterMenuItems searches name/category and filters", () => {
    const items = [item, { ...item, id: "i2", name: "လက်ဖက်သုပ်", category: "အသုပ်" }];
    expect(filterMenuItems(items, "s1", "လက်ဖက်", "အားလုံး").map((i) => i.id)).toEqual(["i2"]);
    expect(filterMenuItems(items, "s1", "", "ထမင်းဟင်း").map((i) => i.id)).toEqual(["i1"]);
    expect(filterMenuItems(items, "other", "", "အားလုံး")).toEqual([]);
  });
});

/* ------------------------------ accept + prep ------------------------------ */

describe("acceptWithPrep", () => {
  it("accepting with +10 moves the promised ETA by 10 minutes", () => {
    const o = order({});
    const r = acceptWithPrep(o, 10, o.placedAt + 60000);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.order.status).toBe("accepted");
      expect(r.order.prepExtraMinutes).toBe(10);
      expect(r.order.etaMinutes).toBe(45);
      expect(r.order.etaDeadline).toBe(o.etaDeadline + 10 * 60000);
    }
  });
  it("accepting with +0 keeps the original ETA", () => {
    const o = order({});
    const r = acceptWithPrep(o, 0);
    expect(r.ok && r.order.etaDeadline).toBe(o.etaDeadline);
    expect(r.ok && r.order.prepExtraMinutes).toBeUndefined();
  });
  it("cannot accept a non-pending order; extra is clamped", () => {
    expect(acceptWithPrep(order({ status: "preparing" }), 10).ok).toBe(false);
    const r = acceptWithPrep(order({}), 999);
    expect(r.ok && r.order.prepExtraMinutes).toBe(60);
  });
  it("rejects malformed ETA, overflow and non-finite prep extensions", () => {
    const base = order({});
    expect(acceptWithPrep({ ...base, etaMinutes: -1 }, 5).ok).toBe(false);
    expect(acceptWithPrep({ ...base, etaMinutes: Number.MAX_SAFE_INTEGER }, 1).ok).toBe(false);
    expect(acceptWithPrep({ ...base, etaDeadline: Number.NaN }, 5).ok).toBe(false);
    expect(acceptWithPrep({ ...base, etaDeadline: 8_640_000_000_000_000 }, 1).ok).toBe(false);
    expect(acceptWithPrep(base, Number.NaN).ok).toBe(false);
    expect(acceptWithPrep(base, Number.POSITIVE_INFINITY).ok).toBe(false);
  });
  it("rejects expired or malformed acceptance deadlines, but allows the exact deadline", () => {
    const base = order({});
    expect(acceptWithPrep(base, 0, base.acceptDeadline).ok).toBe(true);
    expect(acceptWithPrep(base, 0, base.acceptDeadline + 1).ok).toBe(false);
    for (const acceptDeadline of [Number.NaN, Number.POSITIVE_INFINITY, -1, 8_640_000_000_000_001]) {
      expect(acceptWithPrep({ ...base, acceptDeadline }, 0, base.placedAt).ok).toBe(false);
    }
  });
  it("countdown formatting", () => {
    const o = order({});
    expect(acceptSecondsLeft(o, o.acceptDeadline - 83_000)).toBe(83);
    expect(formatCountdown(83)).toBe("1:23");
    expect(formatCountdown(-5)).toBe("0:00");
  });
});

/* ------------------------------ groups / summary / sales ------------------------------ */

describe("owner order groups + today summary", () => {
  const now = new Date(2026, 11, 19, 12, 0).getTime();
  const orders = [
    order({ id: "p", status: "pending", placedAt: now - 1000 }),
    order({ id: "a", status: "accepted", placedAt: now - 2000 }),
    order({ id: "pr", status: "preparing", placedAt: now - 3000 }),
    order({ id: "r", status: "ready", placedAt: now - 4000 }),
    order({ id: "as", status: "assigned", placedAt: now - 5000 }),
    order({ id: "pu", status: "picked_up", placedAt: now - 6000 }),
    order({ id: "d", status: "delivered", placedAt: now - 7000, deliveredAt: now - 60000, subtotal: 9000 }),
    order({ id: "x", shopId: "other", status: "pending", placedAt: now }),
  ];
  it("groups in work order, own shop only", () => {
    const groups = groupOwnerOrders(orders, "s1");
    expect(groups.map((g) => [g.group, g.orders.length])).toEqual([
      ["new", 1], ["kitchen", 2], ["ready", 2], ["delivering", 1], ["done", 1],
    ]);
  });
  it("deletes a menu item only when it belongs to the active shop", () => {
    const ownItem = { ...item, id: "shared-id", shopId: "s1" };
    const otherItem = { ...item, id: "shared-id", shopId: "s2" };
    expect(deleteShopMenuItem([ownItem, otherItem], "s1", "shared-id")).toEqual([otherItem]);
    expect(deleteShopMenuItem([ownItem, otherItem], "s1", "missing-id")).toEqual([ownItem, otherItem]);
  });
  it("patches the latest own-shop menu item without losing unrelated fields", () => {
    const latest = { ...item, name: "နောက်ဆုံးအမည်", price: 5200, isAvailable: true };
    const other = { ...item, id: "i2", shopId: "s2" };
    expect(patchShopMenuItem([latest, other], "s1", "i1", { isAvailable: false }))
      .toEqual([{ ...latest, isAvailable: false }, other]);
    expect(patchShopMenuItem([other], "s1", "i1", { isAvailable: false })).toEqual([other]);
  });
  it("rejects stale menu edit snapshots instead of overwriting newer changes", () => {
    const original = { ...item };
    const newer = { ...item, name: "နောက်ဆုံးပြင်ထားသောအမည်", price: 5200 };
    const staleEdit = { ...original, description: "အဟောင်းကနေ ပြင်ထားသည်" };
    expect(replaceShopMenuItemIfUnchanged([newer], "s1", original, staleEdit)).toEqual([newer]);
    expect(replaceShopMenuItemIfUnchanged([original], "s1", original, staleEdit)).toEqual([staleEdit]);
    expect(replaceShopMenuItemIfUnchanged([original], "s2", original, staleEdit)).toEqual([original]);
    expect(replaceShopMenuItemIfUnchanged([], "s1", original, staleEdit)).toEqual([]);
  });
  it("upserts menu items only inside the active shop even when IDs collide", () => {
    const otherItem = { ...item, id: "shared-id", shopId: "s2", name: "တခြားဆိုင်" };
    const ownItem = { ...item, id: "shared-id", shopId: "s1", name: "ကိုယ့်ဆိုင်" };
    const updatedOwn = { ...ownItem, name: "ပြင်ပြီး" };
    expect(upsertShopMenuItem([otherItem, ownItem], "s1", updatedOwn))
      .toEqual([otherItem, updatedOwn]);
    expect(upsertShopMenuItem([otherItem], "s1", ownItem)).toEqual([otherItem]);
    expect(upsertShopMenuItem([ownItem], "s2", ownItem)).toEqual([ownItem]);
  });
  it("updates only shops owned by the active owner and rejects ID collisions", () => {
    const own = { ...shop, ownerId: "owner-a" };
    const other = { ...shop, id: "s2", ownerId: "owner-b" };
    const changed = { ...own, name: "ပြင်ပြီး" };
    expect(upsertOwnerShop([own, other], changed, "owner-a")).toEqual([changed, other]);
    const collision = { ...other, id: "new-id", ownerId: "owner-a" };
    expect(upsertOwnerShop([other], collision, "owner-a")).toEqual([other, collision]);
    expect(upsertOwnerShop([own, other], { ...other, name: "မမှန်" }, "owner-a")).toEqual([own, other]);
    expect(upsertOwnerShop([own], { ...own, ownerId: "owner-b" }, "owner-a")).toEqual([own]);
    const linkedLegacy = { ...shop, ownerId: undefined };
    expect(upsertOwnerShop([linkedLegacy], linkedLegacy, "owner-a", ["s1"]))
      .toEqual([{ ...linkedLegacy, ownerId: "owner-a" }]);
  });
  it("resolves reject targets only from the active shop", () => {
    const own = order({ id: "same-id", shopId: "s1" });
    const other = order({ id: "same-id", shopId: "other" });
    expect(findOwnerOrder([other, own], "s1", "same-id")).toBe(own);
    expect(findOwnerOrder([other], "s1", "same-id")).toBeUndefined();
    expect(findOwnerOrder([own, { ...own, code: "DUPLICATE" }], "s1", "same-id")).toBeUndefined();
  });
  it("today summary counts and sales", () => {
    expect(ownerTodaySummary(orders, "s1", now)).toEqual({
      ordersToday: 7, pending: 1, kitchen: 2, ready: 2,
      deliveredToday: 1, salesToday: 9000,
    });
  });
});

describe("sales + settlement", () => {
  const now = new Date(2026, 11, 19, 12, 0).getTime();
  const day = 24 * 60 * 60 * 1000;
  const orders = [
    order({ id: "d1", status: "delivered", deliveredAt: now - 3600000, subtotal: 9000, codCollected: 10000 }),
    order({
      id: "d2", status: "delivered", deliveredAt: now - day, subtotal: 4500,
      paymentMethod: "kbzpay", total: 5500,
      items: [{ itemId: "i1", name: "ထမင်းဟင်း", unitPrice: 4500, qty: 1 }],
    }),
    order({ id: "d3", status: "delivered", deliveredAt: now - 10 * day, subtotal: 99999 }),
    order({ id: "p", status: "pending" }),
  ];
  it("salesByDay covers 7 days, delivered-date based", () => {
    const week = salesByDay(orders, "s1", 7, now);
    expect(week).toHaveLength(7);
    expect(week[6].sales).toBe(9000);
    expect(week[5].sales).toBe(4500);
    expect(week.reduce((a, d) => a + d.sales, 0)).toBe(13500);
  });
  it("topItems ranks by qty within the window", () => {
    const top = topItems(orders, "s1", now - 7 * day);
    expect(top).toEqual([{ name: "ထမင်းဟင်း", qty: 3, amount: 13500 }]);
  });
  it("settlement: commission null until set, exact when set", () => {
    const unset = ownerSettlement(orders, "s1", now, null);
    expect(unset).toMatchObject({ delivered: 1, itemsSubtotal: 9000, codCollected: 10000, commission: null, netAfterCommission: null });
    const set = ownerSettlement(orders, "s1", now, 10);
    expect(set.commission).toBe(900);
    expect(set.netAfterCommission).toBe(8100);
  });
  it("orderSummaryText carries items, totals, customer, ETA", () => {
    const text = orderSummaryText(order({ prepExtraMinutes: 10, note: "အစပ်လျှော့" }));
    expect(text).toContain("ထမင်းဟင်း × 2");
    expect(text).toContain("9,000 ကျပ်");
    expect(text).toContain("09123456789");
    expect(text).toContain("+10 မိနစ်");
    expect(text).toContain("အစပ်လျှော့");
  });
});

/* ------------------------------ migration ------------------------------ */

describe("Section 1 migration (v4)", () => {
  it("preserves existing data and seeds menuCategories from items", () => {
    const state = seedState();
    const old = { ...state, schemaVersion: 3,
      shops: state.shops.map((s) => ({ ...s, isDemo: false })),
      items: state.items.map((i) => ({ ...i, isDemo: false })),
      orders: state.orders.map((o) => ({ ...o, isDemo: false })),
      riders: state.riders.map((r) => ({ ...r, isDemo: false })),
      wards: state.wards.map((w) => ({ ...w, isDemo: false })),
    };
    for (const s of old.shops) { delete s.menuCategories; delete s.closedDays; }
    const migrated = migrateState(old);
    expect(migrated.schemaVersion).toBe(11);
    expect(migrated.shops).toHaveLength(state.shops.length);
    expect(migrated.items).toHaveLength(state.items.length);
    expect(migrated.orders.length).toBeGreaterThan(0);
    const shwe = migrated.shops.find((s) => s.id === "shop-shwe")!;
    expect(shwe.menuCategories).toEqual(["ထမင်းဟင်း", "အသုပ်"]);
    expect(shwe.closedDays).toEqual([]);
  });
  it("does not overwrite owner-saved categories on later loads", () => {
    const state = seedState();
    state.shops[0] = { ...state.shops[0], isDemo: false };
    state.shops[0].menuCategories = ["အချိုပွဲ"];
    const migrated = migrateState(state);
    expect(migrated.shops[0].menuCategories).toEqual(["အချိုပွဲ"]);
  });
});


/* ------------------------ tenant-scoped order actions ------------------------ */

describe("applyOrderActionToOrders tenant scope", () => {
  it("updates only the order matching both order ID and shop ID", () => {
    const otherShopOrder = order({ shopId: "s2", shopName: "အခြားဆိုင်", status: "pending" });
    const ownShopOrder = order({ shopId: "s1", status: "pending" });
    const result = applyOrderActionToOrders(
      [otherShopOrder, ownShopOrder],
      { orderId: "o1", shopId: "s1", action: "accept" },
      Date.now(),
    );

    expect(result.result.ok).toBe(true);
    expect(result.orders[0]).toBe(otherShopOrder);
    expect(result.orders[1].shopId).toBe("s1");
    expect(result.orders[1].status).toBe("accepted");
  });

  it("fails closed when the same order ID is duplicated inside one shop", () => {
    const first = order({ shopId: "s1", status: "pending" });
    const duplicate = order({ shopId: "s1", status: "pending", code: "SMH-DUP" });
    const result = applyOrderActionToOrders(
      [first, duplicate],
      { orderId: "o1", shopId: "s1", action: "accept" },
      Date.now(),
    );

    expect(result.result).toEqual({ ok: false, reason: "ambiguous-order" });
    expect(result.orders).toEqual([first, duplicate]);
    expect(first.status).toBe("pending");
    expect(duplicate.status).toBe("pending");
  });
  it("fails closed when the requested shop does not own the matching order", () => {
    const existing = order({ shopId: "s2" });
    const result = applyOrderActionToOrders(
      [existing],
      { orderId: "o1", shopId: "s1", action: "accept" },
      Date.now(),
    );

    expect(result.result).toEqual({ ok: false, reason: "not-found" });
    expect(result.orders).toBeDefined();
    expect(result.orders[0]).toBe(existing);
    expect(existing.status).toBe("pending");
  });
});
