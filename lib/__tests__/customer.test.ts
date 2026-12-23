import { describe, expect, it } from "vitest";
import { demoSeedState as seedState } from "../seed";
import { migrateState } from "../store";
import { addToCart, clearCart, lineKey, updateCartLine } from "../logic";
import { createOrder, reorderToCart } from "../order-logic";
import {
  deleteAddress, emptyCustomer, etaMinutesLeft, groupCustomerOrders,
  minOrderProgress, recentlyOrderedShops, searchMenuItems, setDefaultAddress,
  shopClosedLabel, sortShops, toggleFavourite, upsertAddress, isAddressWardValid,
  shouldResetAddressForWardChange,
} from "../customer-logic";

const seed = seedState();
const ward = seed.wards[0];

describe("favourites", () => {
  it("toggles on and off, newest first", () => {
    let c = toggleFavourite(emptyCustomer(), "shop-shwe");
    c = toggleFavourite(c, "shop-shan");
    expect(c.favouriteShopIds).toEqual(["shop-shan", "shop-shwe"]);
    c = toggleFavourite(c, "shop-shwe");
    expect(c.favouriteShopIds).toEqual(["shop-shan"]);
  });
});

describe("saved addresses", () => {
  it("first address becomes default; setDefault/delete keep one default", () => {
    let c = upsertAddress(emptyCustomer(), { label: "အိမ်", wardId: "ward-1", address: "လမ်း ၁", landmark: "" });
    c = upsertAddress(c, { label: "အလုပ်", wardId: "ward-2", address: "လမ်း ၂", landmark: "ဈေးအနီး" });
    expect(c.addresses.map((a) => a.isDefault)).toEqual([true, false]);
    c = setDefaultAddress(c, c.addresses[1].id);
    expect(c.addresses.map((a) => a.isDefault)).toEqual([false, true]);
    c = deleteAddress(c, c.addresses[1].id);
    expect(c.addresses).toHaveLength(1);
    expect(c.addresses[0].isDefault).toBe(true);
  });
  it("detects saved addresses whose Ward no longer exists", () => {
    expect(isAddressWardValid("ward-1", seed.wards)).toBe(true);
    expect(isAddressWardValid("deleted-ward", seed.wards)).toBe(false);
    expect(isAddressWardValid("", seed.wards)).toBe(false);
  });
  it("requires re-entering an address when the selected Ward changes", () => {
    expect(shouldResetAddressForWardChange("ward-1", "ward-2")).toBe(true);
    expect(shouldResetAddressForWardChange("ward-1", "ward-1")).toBe(false);
  });
  it("editing keeps id and can move the default", () => {
    let c = upsertAddress(emptyCustomer(), { label: "အိမ်", wardId: "ward-1", address: "A", landmark: "" });
    const id = c.addresses[0].id;
    c = upsertAddress(c, { id, label: "အိမ်သစ်", wardId: "ward-3", address: "B", landmark: "", isDefault: true });
    expect(c.addresses).toHaveLength(1);
    expect(c.addresses[0]).toMatchObject({ id, label: "အိမ်သစ်", wardId: "ward-3", isDefault: true });
  });
});

describe("search & sort (real fields only)", () => {
  it("finds menu items across shops", () => {
    const hits = searchMenuItems(seed.shops, seed.items, "ခေါက်ဆွဲ");
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].shop.id).toBe("shop-shan");
    expect(searchMenuItems(seed.shops, seed.items, "  ")).toEqual([]);
  });
  it("open shops first; fastest = prep+delivery; min-order ascending", () => {
    const shops = seed.shops.map((s) =>
      s.id === "shop-grill" ? { ...s, minOrder: 9000 } : s.id === "shop-shwe" ? { ...s, minOrder: 3000 } : s);
    const open = sortShops(shops, "open", ward);
    expect(open[open.length - 1].id).toBe("shop-tea"); // closed last
    const fast = sortShops(shops, "fastest", ward);
    expect(fast[0].id).toBe("shop-shan"); // prep 10
    const min = sortShops(shops, "min-order", ward);
    expect(min.findIndex((s) => s.id === "shop-shwe")).toBeLessThan(min.findIndex((s) => s.id === "shop-grill"));
  });
  it("closed label explains suspended/hours", () => {
    const shop = seed.shops[0];
    expect(shopClosedLabel({ ...shop, isSuspended: true })).toBe("ယာယီရပ်ထားသည်");
    expect(shopClosedLabel(shop)).toBeNull();
    expect(shopClosedLabel({ ...shop, isOpen: false })).toBe("ပိတ်ထားသည်");
  });
});

describe("recently ordered / progress / countdown / groups", () => {
  it("recent shops from real orders, cancelled skipped", () => {
    const recent = recentlyOrderedShops(seed.orders, seed.shops);
    expect(recent.length).toBeGreaterThan(0);
    expect(new Set(recent.map((s) => s.id)).size).toBe(recent.length);
  });
  it("min-order progress", () => {
    expect(minOrderProgress(2000, 5000)).toMatchObject({ remaining: 3000, met: false });
    expect(minOrderProgress(6000, 5000)).toMatchObject({ remaining: 0, ratio: 1, met: true });
    expect(minOrderProgress(0, undefined).met).toBe(true);
  });
  it("eta countdown and grouping", () => {
    const order = seed.orders[0];
    expect(etaMinutesLeft(order, order.etaDeadline - 10 * 60000)).toBe(10);
    expect(etaMinutesLeft(order, order.etaDeadline + 5 * 60000)).toBe(-5);
    const g = groupCustomerOrders(seed.orders);
    expect(g.active.length + g.done.length + g.ended.length).toBe(seed.orders.length);
  });
});

describe("checkout cart integrity", () => {
  const shop = seed.shops[0];
  const ward = seed.wards[0];
  const item = seed.items.find((i) => i.shopId === shop.id)!;
  const base = {
    items: seed.items, shop, ward,
    input: { customerName: "A", phone: "09123456789", address: "လမ်း ၁", landmark: "", note: "", paymentMethod: "cod" as const },
    acceptTimeoutMinutes: 10, existingOrderCount: 0, now: Date.now(),
  };

  it("rejects a cart whose shop does not match the checkout shop", () => {
    expect(createOrder({ ...base, cart: { shopId: "another-shop", lines: [{ itemId: item.id, qty: 1 }] } }))
      .toMatchObject({ ok: false, reason: "invalid-cart" });
  });

  it("rejects an item belonging to another shop", () => {
    const other = seed.items.find((i) => i.shopId !== shop.id)!;
    expect(createOrder({ ...base, cart: { shopId: shop.id, lines: [{ itemId: other.id, qty: 1 }] } }))
      .toMatchObject({ ok: false, reason: "invalid-cart" });
  });

  it("rejects non-positive, fractional, and unknown-option quantities", () => {
    for (const qty of [0, -1, 1.5, Number.NaN]) {
      expect(createOrder({ ...base, cart: { shopId: shop.id, lines: [{ itemId: item.id, qty }] } }))
        .toMatchObject({ ok: false, reason: "invalid-cart" });
    }
    expect(createOrder({ ...base, cart: { shopId: shop.id, lines: [{ itemId: item.id, qty: 1, option: "not-a-real-option" }] } }))
      .toMatchObject({ ok: false, reason: "invalid-cart" });
  });

  it("rejects invalid unit prices, unsafe totals, and corrupted delivery fees", () => {
    for (const price of [-1, 1.25, Number.NaN, Number.POSITIVE_INFINITY]) {
      const corruptedItems = seed.items.map((entry) => entry.id === item.id ? { ...entry, price } : entry);
      expect(createOrder({ ...base, items: corruptedItems, cart: { shopId: shop.id, lines: [{ itemId: item.id, qty: 1 }] } }))
        .toMatchObject({ ok: false, reason: "invalid-cart" });
    }
    expect(createOrder({ ...base, cart: { shopId: shop.id, lines: [{ itemId: item.id, qty: Number.MAX_SAFE_INTEGER }] } }))
      .toMatchObject({ ok: false, reason: "invalid-cart" });
    expect(createOrder({ ...base, ward: { ...ward, deliveryFee: Number.NaN }, cart: { shopId: shop.id, lines: [{ itemId: item.id, qty: 1 }] } }))
      .toMatchObject({ ok: false, reason: "invalid-ward" });
  });
});

describe("per-item note flows cart → order → reorder", () => {
  it("different notes stay separate lines; edit merges duplicates", () => {
    const shop = seed.shops[0];
    const item = seed.items.find((i) => i.id === "item-pork")!;
    let r = addToCart(clearCart(), shop, item, 1, undefined, "အစပ်လျှော့");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    r = addToCart(r.cart, shop, item, 1);
    expect(r.ok && r.cart.lines).toHaveLength(2);
    if (!r.ok) return;
    const noted = r.cart.lines.find((l) => l.note)!;
    const merged = updateCartLine(r.cart, lineKey(noted), { note: undefined });
    expect(merged.lines).toHaveLength(1);
    expect(merged.lines[0].qty).toBe(2);
  });
  it("order snapshots the note and reorder restores it", () => {
    const shop = seed.shops[0];
    const item = seed.items.find((i) => i.id === "item-pork")!;
    const added = addToCart(clearCart(), shop, item, 2, undefined, "ဆီနည်းနည်း");
    if (!added.ok) throw new Error("add failed");
    const created = createOrder({
      cart: added.cart, items: seed.items, shop, ward,
      input: { customerName: "A", phone: "09123456789", address: "လမ်း ၁", landmark: "", note: "", paymentMethod: "cod" },
      acceptTimeoutMinutes: 10, existingOrderCount: 0,
    });
    if (!created.ok) throw new Error("create failed");
    expect(created.order.items[0].note).toBe("ဆီနည်းနည်း");
    const re = reorderToCart(created.order, clearCart(), seed.shops, seed.items);
    expect(re.ok).toBe(true);
    expect(re.cart.lines[0].note).toBe("ဆီနည်းနည်း");
  });
});

describe("migration v6 → v7", () => {
  it("adds empty customer profile, keeps data", () => {
    const fixture = seedState();
    const old = { ...fixture, schemaVersion: 6, customer: undefined,
      shops: fixture.shops.map((s) => ({ ...s, isDemo: false })),
      items: fixture.items.map((i) => ({ ...i, isDemo: false })),
      orders: fixture.orders.map((o) => ({ ...o, isDemo: false })),
      riders: fixture.riders.map((r) => ({ ...r, isDemo: false })),
      wards: fixture.wards.map((w) => ({ ...w, isDemo: false })),
    };
    const migrated = migrateState(old);
    expect(migrated.schemaVersion).toBe(11);
    expect(migrated.customer).toEqual({ name: "", phone: "", addresses: [], favouriteShopIds: [] });
    expect(migrated.shops.length).toBe(seed.shops.length);
  });
});
