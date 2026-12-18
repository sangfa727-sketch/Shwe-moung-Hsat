import type { AppState, Cart, CartLine, MenuItem, Shop, Ward } from "./types";

export function formatMMK(amount: number): string {
  return `${Math.round(amount).toLocaleString("en-US")} ကျပ်`;
}

export function lineKey(line: Pick<CartLine, "itemId" | "option">): string {
  return `${line.itemId}::${line.option ?? ""}`;
}

export type AddResult =
  | { ok: true; cart: Cart }
  | { ok: false; reason: "other-shop" | "sold-out" | "shop-closed"; cart: Cart };

/** Add an item to the cart, enforcing the one-shop-only rule. */
export function addToCart(cart: Cart, shop: Shop, item: MenuItem, qty = 1, option?: string): AddResult {
  if (!shop.isOpen) return { ok: false, reason: "shop-closed", cart };
  if (!item.isAvailable) return { ok: false, reason: "sold-out", cart };
  if (cart.shopId && cart.shopId !== shop.id && cart.lines.length > 0) {
    return { ok: false, reason: "other-shop", cart };
  }
  const key = lineKey({ itemId: item.id, option });
  const lines = cart.lines.map((l) => ({ ...l }));
  const existing = lines.find((l) => lineKey(l) === key);
  if (existing) existing.qty += qty;
  else lines.push({ itemId: item.id, option, qty });
  return { ok: true, cart: { shopId: shop.id, lines } };
}

export function setLineQty(cart: Cart, key: string, qty: number): Cart {
  const lines = cart.lines
    .map((l) => (lineKey(l) === key ? { ...l, qty } : l))
    .filter((l) => l.qty > 0);
  return { shopId: lines.length ? cart.shopId : null, lines };
}

export function clearCart(): Cart {
  return { shopId: null, lines: [] };
}

export interface CartTotals {
  itemCount: number;
  subtotal: number;
  deliveryFee: number;
  total: number;
  etaMinutes: number | null;
}

export function cartTotals(cart: Cart, items: MenuItem[], shop: Shop | undefined, ward: Ward | undefined): CartTotals {
  let itemCount = 0;
  let subtotal = 0;
  for (const line of cart.lines) {
    const item = items.find((i) => i.id === line.itemId);
    if (!item) continue;
    itemCount += line.qty;
    subtotal += item.price * line.qty;
  }
  const deliveryFee = itemCount > 0 && ward ? ward.deliveryFee : 0;
  const etaMinutes = shop && ward ? shop.prepMinutes + ward.deliveryMinutes : null;
  return { itemCount, subtotal, deliveryFee, total: subtotal + deliveryFee, etaMinutes };
}

/** ETA shown before ordering: shop prep time + ward delivery time. */
export function etaMinutes(shop: Shop, ward: Ward): number {
  return shop.prepMinutes + ward.deliveryMinutes;
}

/* ---------- Menu / ward CRUD (pure, so it is unit-testable) ---------- */

export function upsertItem(items: MenuItem[], item: MenuItem): MenuItem[] {
  const idx = items.findIndex((i) => i.id === item.id);
  if (idx === -1) return [...items, item];
  const next = items.slice();
  next[idx] = item;
  return next;
}

export function deleteItem(items: MenuItem[], itemId: string): MenuItem[] {
  return items.filter((i) => i.id !== itemId);
}

export function upsertShop(shops: Shop[], shop: Shop): Shop[] {
  const idx = shops.findIndex((s) => s.id === shop.id);
  if (idx === -1) return [...shops, shop];
  const next = shops.slice();
  next[idx] = shop;
  return next;
}

export function upsertWard(wards: Ward[], ward: Ward): Ward[] {
  const idx = wards.findIndex((w) => w.id === ward.id);
  if (idx === -1) return [...wards, ward];
  const next = wards.slice();
  next[idx] = ward;
  return next;
}

export type DeleteWardResult = { ok: true; wards: Ward[] } | { ok: false; reason: "in-use" | "last-ward"; wards: Ward[] };

/** A ward cannot be deleted while a shop sits in it, nor if it is the last ward. */
export function deleteWard(state: Pick<AppState, "wards" | "shops">, wardId: string): DeleteWardResult {
  if (state.wards.length <= 1) return { ok: false, reason: "last-ward", wards: state.wards };
  if (state.shops.some((s) => s.wardId === wardId)) return { ok: false, reason: "in-use", wards: state.wards };
  return { ok: true, wards: state.wards.filter((w) => w.id !== wardId) };
}

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
