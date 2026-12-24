import type { AppState, Cart, CartLine, MenuItem, Shop, Ward } from "./types";

export function formatMMK(amount: number): string {
  const rounded = Math.round(amount);
  if (!Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(rounded)) {
    return "ဈေးနှုန်း မမှန်ကန်ပါ";
  }
  return `${rounded.toLocaleString("en-US")} ကျပ်`;
}

export function lineKey(line: Pick<CartLine, "itemId" | "option" | "note">): string {
  return `${line.itemId}::${line.option ?? ""}::${(line.note ?? "").trim()}`;
}

export type AddResult =
  | { ok: true; cart: Cart }
  | { ok: false; reason: "other-shop" | "sold-out" | "shop-closed" | "invalid-item" | "invalid-quantity" | "invalid-option"; cart: Cart };

/** Extra MMK for a chosen option (Section 1; missing entries mean +0).
 * A present but malformed price must propagate as invalid, never silently
 * become a free option or the base item price.
 */
export function optionDelta(item: MenuItem, option?: string): number {
  if (!option || !item.optionPrices
    || !Object.prototype.hasOwnProperty.call(item.optionPrices, option)) return 0;
  const value: unknown = item.optionPrices[option];
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : Number.NaN;
}

/** What one unit costs with the chosen option. */
export function unitPriceWithOption(item: MenuItem, option?: string): number {
  return item.price + optionDelta(item, option);
}

/* ------------------------- Opening hours ------------------------- */

/** "HH:MM" (24h) → minutes since midnight, or null when invalid. */
export function parseTimeToMinutes(raw: string | undefined): number | null {
  if (!raw) return null;
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(raw.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export type ShopOpenState =
  | { open: true }
  | { open: false; reason: "not-approved" | "suspended" | "manual" | "closed-day" | "outside-hours" };

/**
 * Effective open state (Section 1): the owner's manual toggle is the
 * master switch; closed weekdays and the opening-hours window can only
 * close further. A window whose close <= open runs past midnight
 * (17:00–02:00): the early-morning part belongs to the previous day,
 * so a closed weekday blocks the evening it starts, not the small
 * hours after midnight.
 */
export function shopOpenState(shop: Shop, now = Date.now()): ShopOpenState {
  // Unapproved registration (pending/rejected) is never orderable.
  if (shop.approvalStatus && shop.approvalStatus !== "approved") {
    return { open: false, reason: "not-approved" };
  }
  // Admin suspension (Section 2) overrides everything else.
  if (shop.isSuspended) return { open: false, reason: "suspended" };
  if (!shop.isOpen) return { open: false, reason: "manual" };
  const d = new Date(now);
  const mins = d.getHours() * 60 + d.getMinutes();
  const open = parseTimeToMinutes(shop.openTime);
  const close = parseTimeToMinutes(shop.closeTime);
  const closedDays = shop.closedDays ?? [];
  const overnight = open !== null && close !== null && close <= open;
  const inEarlyHours = overnight && mins < close!;
  const sessionDay = inEarlyHours ? (d.getDay() + 6) % 7 : d.getDay();
  if (closedDays.includes(sessionDay)) return { open: false, reason: "closed-day" };
  if (open === null || close === null || open === close) return { open: true };
  const inside = overnight ? mins >= open || mins < close : mins >= open && mins < close;
  return inside ? { open: true } : { open: false, reason: "outside-hours" };
}

export function isShopOpenNow(shop: Shop, now = Date.now()): boolean {
  return shopOpenState(shop, now).open;
}

/** Add an item to the cart, enforcing the one-shop-only rule. */
export function addToCart(cart: Cart, shop: Shop, item: MenuItem, qty = 1, option?: string, note?: string): AddResult {
  if (!isShopOpenNow(shop)) return { ok: false, reason: "shop-closed", cart };
  if (!item.isAvailable) return { ok: false, reason: "sold-out", cart };
  if (item.shopId !== shop.id || !Number.isSafeInteger(item.price) || item.price < 0) {
    return { ok: false, reason: "invalid-item", cart };
  }
  if (!Number.isSafeInteger(qty) || qty < 1) return { ok: false, reason: "invalid-quantity", cart };
  if (option !== undefined && !(item.options ?? []).includes(option)) {
    return { ok: false, reason: "invalid-option", cart };
  }
  if (cart.shopId && cart.shopId !== shop.id && cart.lines.length > 0) {
    return { ok: false, reason: "other-shop", cart };
  }
  const unitPrice = unitPriceWithOption(item, option);
  if (!Number.isSafeInteger(unitPrice) || unitPrice < 0) {
    return { ok: false, reason: "invalid-item", cart };
  }
  if (!Number.isSafeInteger(unitPrice * qty)) {
    return { ok: false, reason: "invalid-quantity", cart };
  }
  const cleanNote = note?.trim() || undefined;
  const key = lineKey({ itemId: item.id, option, note: cleanNote });
  const lines = cart.lines.map((l) => ({ ...l }));
  const existing = lines.find((l) => lineKey(l) === key);
  if (existing) {
    const combinedQty = existing.qty + qty;
    if (!Number.isSafeInteger(existing.qty) || existing.qty < 1
      || !Number.isSafeInteger(combinedQty) || !Number.isSafeInteger(unitPrice * combinedQty)) {
      return { ok: false, reason: "invalid-quantity", cart };
    }
    existing.qty = combinedQty;
  } else {
    lines.push({ itemId: item.id, option, qty, note: cleanNote });
  }
  return { ok: true, cart: { shopId: shop.id, lines } };
}

export function setLineQty(cart: Cart, key: string, qty: number): Cart {
  if (!Number.isSafeInteger(qty) || qty < 0) return cart;
  const lines = cart.lines
    .map((l) => (lineKey(l) === key ? { ...l, qty } : l))
    .filter((l) => l.qty > 0);
  return { shopId: lines.length ? cart.shopId : null, lines };
}

/**
 * Edit one cart line (Section 4): change option and/or per-item note.
 * If the edited line now matches another line, quantities merge so the
 * cart never shows duplicate rows.
 */
export function updateCartLine(
  cart: Cart, key: string, patch: { option?: string; note?: string },
): Cart {
  const lines: CartLine[] = [];
  for (const l of cart.lines) {
    const isTarget = lineKey(l) === key;
    const next = isTarget
      ? {
          ...l,
          // Omitted patch fields mean "leave unchanged"; an explicitly
          // present undefined option means the user cleared the option.
          ...(Object.prototype.hasOwnProperty.call(patch, "option")
            ? { option: patch.option }
            : {}),
          ...(Object.prototype.hasOwnProperty.call(patch, "note")
            ? { note: patch.note?.trim() || undefined }
            : {}),
        }
      : { ...l };
    const dup = lines.find((x) => lineKey(x) === lineKey(next));
    if (dup) {
      const combinedQty = dup.qty + next.qty;
      if (!Number.isSafeInteger(dup.qty) || dup.qty < 1
        || !Number.isSafeInteger(next.qty) || next.qty < 1
        || !Number.isSafeInteger(combinedQty)) return cart;
      dup.qty = combinedQty;
    } else {
      if (!Number.isSafeInteger(next.qty) || next.qty < 1) return cart;
      lines.push(next);
    }
  }
  return { shopId: lines.length ? cart.shopId : null, lines };
}

/** True when a persisted cart contains a line that cannot be ordered as-is. */
export function hasUnavailableCartItems(cart: Cart, items: MenuItem[], shopId: string | undefined): boolean {
  if (!shopId || cart.shopId !== shopId) return true;
  return cart.lines.some((line) => {
    const item = items.find((candidate) => candidate.id === line.itemId);
    return !item || item.shopId !== shopId || !item.isAvailable
      || (line.option !== undefined && !(item.options ?? []).includes(line.option));
  });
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
  const invalid: CartTotals = {
    itemCount: Number.NaN,
    subtotal: Number.NaN,
    deliveryFee: Number.NaN,
    total: Number.NaN,
    etaMinutes: null,
  };
  let itemCount = 0;
  let subtotal = 0;
  for (const line of cart.lines) {
    const item = items.find((i) => i.id === line.itemId);
    // Preserve the existing stale-item behavior: deleted menu items are
    // excluded from totals and can be explicitly removed from the cart UI.
    if (!item) continue;
    if (!Number.isSafeInteger(line.qty) || line.qty < 1
      || !Number.isSafeInteger(item.price) || item.price < 0
      || (line.option !== undefined && !(item.options ?? []).includes(line.option))) {
      return invalid;
    }
    const unitPrice = unitPriceWithOption(item, line.option);
    if (!Number.isSafeInteger(unitPrice) || unitPrice < 0) return invalid;
    const lineTotal = unitPrice * line.qty;
    if (!Number.isSafeInteger(lineTotal) || lineTotal < 0
      || !Number.isSafeInteger(itemCount + line.qty)
      || !Number.isSafeInteger(subtotal + lineTotal)) {
      return invalid;
    }
    itemCount += line.qty;
    subtotal += lineTotal;
  }
  const deliveryFee = itemCount > 0 && ward ? ward.deliveryFee : 0;
  if (!Number.isSafeInteger(deliveryFee) || deliveryFee < 0) return invalid;
  const total = subtotal + deliveryFee;
  if (!Number.isSafeInteger(total) || total < 0) return invalid;
  const etaTotal = shop && ward ? shop.prepMinutes + ward.deliveryMinutes : null;
  const etaMinutes = etaTotal !== null && Number.isSafeInteger(etaTotal) && etaTotal >= 0
    ? etaTotal
    : null;
  return { itemCount, subtotal, deliveryFee, total, etaMinutes };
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
