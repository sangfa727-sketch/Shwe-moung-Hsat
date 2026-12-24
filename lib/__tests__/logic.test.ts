import { describe, expect, it } from "vitest";
import {
  addToCart, cartTotals, clearCart, deleteItem, deleteWard, etaMinutes,
  formatMMK, hasUnavailableCartItems, lineKey, setLineQty, updateCartLine, upsertItem, upsertWard,
} from "../logic";
import { demoSeedState as seedState } from "../seed";

const seed = seedState();
const shopA = seed.shops[0];
const shopB = seed.shops[1];
const itemA = seed.items.find((i) => i.shopId === shopA.id && i.isAvailable)!;
const soldOut = seed.items.find((i) => !i.isAvailable)!;
const closedShop = seed.shops.find((s) => !s.isOpen)!;
const closedItem = seed.items.find((i) => i.shopId === closedShop.id)!;
const ward1 = seed.wards[0];
const ward2 = seed.wards[1];

describe("cart", () => {
  it("adds items and totals subtotal + ward fee", () => {
    const r = addToCart(clearCart(), shopA, itemA, 2, "အစပ်များ");
    expect(r.ok).toBe(true);
    const totals = cartTotals(r.cart, seed.items, shopA, ward1);
    expect(totals.itemCount).toBe(2);
    expect(totals.subtotal).toBe(itemA.price * 2);
    expect(totals.deliveryFee).toBe(ward1.deliveryFee);
    expect(totals.total).toBe(itemA.price * 2 + ward1.deliveryFee);
  });

  it("switching ward changes fee and ETA", () => {
    const r = addToCart(clearCart(), shopA, itemA, 1);
    const t1 = cartTotals(r.cart, seed.items, shopA, ward1);
    const t2 = cartTotals(r.cart, seed.items, shopA, ward2);
    expect(t2.deliveryFee - t1.deliveryFee).toBe(ward2.deliveryFee - ward1.deliveryFee);
    expect(etaMinutes(shopA, ward2)).toBe(shopA.prepMinutes + ward2.deliveryMinutes);
    expect(t2.etaMinutes).toBe(shopA.prepMinutes + ward2.deliveryMinutes);
  });

  it("enforces one-shop-only rule", () => {
    const first = addToCart(clearCart(), shopA, itemA, 1);
    const itemB = seed.items.find((i) => i.shopId === shopB.id && i.isAvailable)!;
    const second = addToCart(first.cart, shopB, itemB, 1);
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.reason).toBe("other-shop");
    expect(second.cart.lines).toHaveLength(1);
  });

  it("blocks sold-out items and closed shops", () => {
    const soldOutShop = seed.shops.find((s) => s.id === soldOut.shopId)!;
    const r1 = addToCart(clearCart(), soldOutShop, soldOut, 1);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.reason).toBe("sold-out");
    const r2 = addToCart(clearCart(), closedShop, closedItem, 1);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.reason).toBe("shop-closed");
  });

  it("blocks carts containing deleted, sold-out, cross-shop, or stale-option items", () => {
    const valid = addToCart(clearCart(), shopA, itemA, 1);
    expect(hasUnavailableCartItems(valid.cart, seed.items, shopA.id)).toBe(false);
    expect(hasUnavailableCartItems(valid.cart, seed.items, undefined)).toBe(true);
    expect(hasUnavailableCartItems({ ...valid.cart, lines: [{ itemId: "deleted", qty: 1 }] }, seed.items, shopA.id)).toBe(true);
    expect(hasUnavailableCartItems({ ...valid.cart, lines: [{ itemId: soldOut.id, qty: 1 }] }, seed.items, shopA.id)).toBe(true);
    expect(hasUnavailableCartItems({ ...valid.cart, lines: [{ itemId: itemA.id, qty: 1, option: "stale-option" }] }, seed.items, shopA.id)).toBe(true);
    expect(hasUnavailableCartItems(valid.cart, seed.items, shopB.id)).toBe(true);
  });

  it("quantity edit to zero removes the line and clears shop", () => {
    const r = addToCart(clearCart(), shopA, itemA, 1);
    const next = setLineQty(r.cart, lineKey({ itemId: itemA.id }), 0);
    expect(next.lines).toHaveLength(0);
    expect(next.shopId).toBeNull();
  });

  it("rejects invalid cart mutations without changing existing cart", () => {
    const original = addToCart(clearCart(), shopA, itemA, 1);
    const badQty = addToCart(original.cart, shopA, itemA, 1.5);
    expect(badQty).toMatchObject({ ok: false, reason: "invalid-quantity" });
    expect(badQty.cart).toEqual(original.cart);

    const otherShopItem = seed.items.find((i) => i.shopId === shopB.id && i.isAvailable)!;
    expect(addToCart(clearCart(), shopA, otherShopItem, 1))
      .toMatchObject({ ok: false, reason: "invalid-item" });
    expect(addToCart(clearCart(), shopA, itemA, 1, "not-an-option"))
      .toMatchObject({ ok: false, reason: "invalid-option" });
    expect(setLineQty(original.cart, lineKey({ itemId: itemA.id }), 1.25))
      .toEqual(original.cart);
  });

  it("rejects quantity and line-merge overflow without mutating the cart", () => {
    const key = lineKey({ itemId: itemA.id });
    const oversizedExisting = {
      shopId: shopA.id,
      lines: [{ itemId: itemA.id, qty: Number.MAX_SAFE_INTEGER }],
    };
    const added = addToCart(oversizedExisting, shopA, itemA, 1);
    expect(added).toMatchObject({ ok: false, reason: "invalid-quantity" });
    expect(added.cart).toEqual(oversizedExisting);

    const duplicateLines = {
      shopId: shopA.id,
      lines: [
        { itemId: itemA.id, qty: Number.MAX_SAFE_INTEGER },
        { itemId: itemA.id, qty: 1 },
      ],
    };
    expect(updateCartLine(duplicateLines, key, {})).toEqual(duplicateLines);
  });

  it("fails closed when cart quantities or item prices are malformed", () => {
    const malformedLines = [
      { itemId: itemA.id, qty: 0 },
      { itemId: itemA.id, qty: -1 },
      { itemId: itemA.id, qty: 1.5 },
      { itemId: itemA.id, qty: Number.NaN },
      { itemId: itemA.id, qty: Number.POSITIVE_INFINITY },
    ];
    for (const line of malformedLines) {
      const totals = cartTotals({ shopId: shopA.id, lines: [line] }, seed.items, shopA, ward1);
      expect(Number.isNaN(totals.itemCount)).toBe(true);
      expect(Number.isNaN(totals.subtotal)).toBe(true);
      expect(Number.isNaN(totals.total)).toBe(true);
    }

    for (const price of [-1, 1.25, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
      const malformedItem = { ...itemA, price };
      const totals = cartTotals(
        { shopId: shopA.id, lines: [{ itemId: itemA.id, qty: 1 }] },
        [malformedItem], shopA, ward1,
      );
      expect(Number.isNaN(totals.total)).toBe(true);
    }
  });

  it("fails closed on invalid options, line overflow, subtotal overflow and invalid delivery fees", () => {
    const cart = (qty: number, option?: string) => ({
      shopId: shopA.id,
      lines: [{ itemId: itemA.id, qty, option }],
    });
    expect(Number.isNaN(cartTotals(cart(1, "not-an-option"), seed.items, shopA, ward1).total)).toBe(true);
    expect(Number.isNaN(cartTotals(cart(Number.MAX_SAFE_INTEGER), seed.items, shopA, ward1).total)).toBe(true);

    const hugeItem = { ...itemA, price: Number.MAX_SAFE_INTEGER };
    expect(Number.isNaN(cartTotals(cart(2), [hugeItem], shopA, ward1).total)).toBe(true);

    const invalidWard = { ...ward1, deliveryFee: -1 };
    expect(Number.isNaN(cartTotals(cart(1), seed.items, shopA, invalidWard).total)).toBe(true);
    const overflowingWard = { ...ward1, deliveryFee: Number.MAX_SAFE_INTEGER };
    expect(Number.isNaN(cartTotals(cart(1), seed.items, shopA, overflowingWard).total)).toBe(true);
  });

  it("continues to exclude deleted menu items from cart totals", () => {
    const totals = cartTotals(
      { shopId: shopA.id, lines: [{ itemId: "deleted-item", qty: 2 }] },
      seed.items, shopA, ward1,
    );
    expect(totals).toMatchObject({ itemCount: 0, subtotal: 0, deliveryFee: 0, total: 0 });
  });

  it("rejects unsafe option-adjusted unit prices", () => {
    const expensive = {
      ...itemA,
      optionPrices: { "အစပ်များ": Number.MAX_SAFE_INTEGER },
    };
    const result = addToCart(clearCart(), shopA, expensive, 1, "အစပ်များ");
    expect(result).toMatchObject({ ok: false, reason: "invalid-item" });
    expect(result.cart).toEqual(clearCart());
  });

  it("rejects malformed present option prices instead of treating them as zero", () => {
    const invalidPrices: unknown[] = [-1, Number.NaN, Number.POSITIVE_INFINITY, 1.5, "500"];
    for (const price of invalidPrices) {
      const malformed = {
        ...itemA,
        optionPrices: { "အစပ်များ": price },
      } as typeof itemA;
      const result = addToCart(clearCart(), shopA, malformed, 1, "အစပ်များ");
      expect(result).toMatchObject({ ok: false, reason: "invalid-item" });
      expect(result.cart).toEqual(clearCart());
    }
  });

  it("accepts an explicitly configured zero option price", () => {
    const freeOption = { ...itemA, optionPrices: { "အစပ်များ": 0 } };
    const result = addToCart(clearCart(), shopA, freeOption, 1, "အစပ်များ");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(cartTotals(result.cart, [freeOption], shopA, ward1).subtotal).toBe(itemA.price);
    }
  });

  it("preserves omitted cart-line edit fields and allows explicitly clearing an option", () => {
    const withOption = addToCart(clearCart(), shopA, itemA, 1, "အစပ်များ", "သီးသန့်မှတ်ချက်");
    const key = lineKey({ itemId: itemA.id, option: "အစပ်များ", note: "သီးသန့်မှတ်ချက်" });

    const noteOnly = updateCartLine(withOption.cart, key, { note: "မှတ်ချက်အသစ်" });
    expect(noteOnly.lines[0].option).toBe("အစပ်များ");
    expect(noteOnly.lines[0].note).toBe("မှတ်ချက်အသစ်");

    const optionOnly = updateCartLine(withOption.cart, key, { option: "အစပ်နည်း" });
    expect(optionOnly.lines[0].option).toBe("အစပ်နည်း");
    expect(optionOnly.lines[0].note).toBe("သီးသန့်မှတ်ချက်");

    const cleared = updateCartLine(withOption.cart, key, { option: undefined });
    expect(cleared.lines[0].option).toBeUndefined();
    expect(cleared.lines[0].note).toBe("သီးသန့်မှတ်ချက်");
  });

  it("separate options are separate lines", () => {
    let cart = clearCart();
    cart = addToCart(cart, shopA, itemA, 1, "အစပ်နည်း").cart;
    cart = addToCart(cart, shopA, itemA, 1, "အစပ်များ").cart;
    expect(cart.lines).toHaveLength(2);
  });
});

describe("menu and ward CRUD", () => {
  it("upserts and deletes menu items", () => {
    const item = { ...itemA, id: "item-new", name: "အသစ်" };
    const added = upsertItem(seed.items, item);
    expect(added).toHaveLength(seed.items.length + 1);
    const edited = upsertItem(added, { ...item, price: 9999 });
    expect(edited.find((i) => i.id === "item-new")?.price).toBe(9999);
    expect(deleteItem(edited, "item-new")).toHaveLength(seed.items.length);
  });

  it("upserts wards", () => {
    const wards = upsertWard(seed.wards, { ...ward1, deliveryFee: 1234 });
    expect(wards.find((w) => w.id === ward1.id)?.deliveryFee).toBe(1234);
  });

  it("guards deleting a ward in use and the last ward", () => {
    const inUse = deleteWard(seed, shopA.wardId);
    expect(inUse.ok).toBe(false);
    const free = { wards: seed.wards, shops: seed.shops.filter((s) => s.wardId !== "ward-3") };
    expect(deleteWard(free, "ward-3").ok).toBe(true);
    expect(deleteWard({ wards: [ward1], shops: [] }, ward1.id).ok).toBe(false);
  });
});

describe("format", () => {
  it("formats MMK with thousands separators and rejects invalid amounts", () => {
    expect(formatMMK(4500)).toBe("4,500 ကျပ်");
    expect(formatMMK(1000)).toBe("1,000 ကျပ်");
    expect(formatMMK(Number.NaN)).toBe("ဈေးနှုန်း မမှန်ကန်ပါ");
    expect(formatMMK(Number.POSITIVE_INFINITY)).toBe("ဈေးနှုန်း မမှန်ကန်ပါ");
    expect(formatMMK(-1)).toBe("ဈေးနှုန်း မမှန်ကန်ပါ");
  });
});
