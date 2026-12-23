import type {
  Cart, MenuItem, Order, OrderStatus, PaymentMethod, Shop, Ward,
} from "./types";
import {
  addToCart, clearCart, etaMinutes, isShopOpenNow, parseTimeToMinutes, uid,
  unitPriceWithOption,
} from "./logic";

/* ------------------------- Phone validation ------------------------- */

const BURMESE_DIGITS = "၀၁၂၃၄၅၆၇၈၉";

/** Normalise a Myanmar phone number: Burmese digits, spaces, +95 prefix. */
export function normalizePhone(raw: string): string {
  let s = raw.replace(/[၀-၉]/g, (d) => String(BURMESE_DIGITS.indexOf(d)));
  s = s.replace(/[\s\-()]/g, "");
  if (s.startsWith("+95")) s = "0" + s.slice(3);
  else if (s.startsWith("95") && s.length >= 11) s = "0" + s.slice(2);
  return s;
}

/** Myanmar mobile numbers: 09 followed by 7–9 digits. */
export function isValidMyanmarPhone(raw: string): boolean {
  return /^09\d{7,9}$/.test(normalizePhone(raw));
}

/* --------------------------- Order creation -------------------------- */

export interface CheckoutInput {
  customerName: string;
  phone: string;
  address: string;
  landmark: string;
  note: string;
  paymentMethod: PaymentMethod;
}

export type CreateOrderResult =
  | { ok: true; order: Order }
  | { ok: false; reason: "empty-cart" | "shop-closed" | "sold-out" | "invalid-cart" | "invalid-ward" | "invalid-phone" | "missing-name" | "missing-address" | "below-minimum" | "invalid-input" | "invalid-shop" };

export function orderCode(now: number, seq: number): string {
  const d = new Date(now);
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  return `SMH-${ymd}-${String(seq).padStart(3, "0")}`;
}

export function createOrder(args: {
  cart: Cart;
  items: MenuItem[];
  shop: Shop | undefined;
  ward: Ward | undefined;
  input: CheckoutInput;
  acceptTimeoutMinutes: number;
  existingOrderCount: number;
  now?: number;
}): CreateOrderResult {
  const now = args.now ?? Date.now();
  const { cart, items, shop, ward, input } = args;
  if (!shop || !cart || !Array.isArray(cart.lines) || cart.lines.length === 0 || !ward) {
    return { ok: false, reason: "empty-cart" };
  }
  // Runtime state can be stale or tampered with; TypeScript types do not
  // validate data restored from local storage or supplied by the UI.
  if (!Array.isArray(items) || !input
    || typeof input.customerName !== "string"
    || typeof input.phone !== "string"
    || typeof input.address !== "string"
    || typeof input.landmark !== "string"
    || typeof input.note !== "string"
    || !["cod", "kbzpay", "wave"].includes(input.paymentMethod)) {
    return { ok: false, reason: "invalid-input" };
  }
  // A placeholder or corrupted ward must never produce a zero-fee or invalid-ETA order.
  if (!ward.id?.trim() || !ward.name?.trim()
    || !Number.isSafeInteger(ward.deliveryMinutes) || ward.deliveryMinutes < 0
    || !Number.isSafeInteger(ward.deliveryFee) || ward.deliveryFee < 0) {
    return { ok: false, reason: "invalid-ward" };
  }
  const hasOpenTime = shop.openTime !== undefined;
  const hasCloseTime = shop.closeTime !== undefined;
  if (!shop.id?.trim() || !shop.name?.trim()
    || typeof shop.isOpen !== "boolean"
    || !Number.isSafeInteger(shop.prepMinutes) || shop.prepMinutes < 0
    || (shop.minOrder !== undefined && (!Number.isSafeInteger(shop.minOrder) || shop.minOrder < 0))
    || hasOpenTime !== hasCloseTime
    || (hasOpenTime && (typeof shop.openTime !== "string" || typeof shop.closeTime !== "string"
      || parseTimeToMinutes(shop.openTime) === null || parseTimeToMinutes(shop.closeTime) === null
      || shop.openTime === shop.closeTime))
    || (shop.closedDays !== undefined && (!Array.isArray(shop.closedDays)
      || !shop.closedDays.every((day) => Number.isInteger(day) && day >= 0 && day <= 6)))) {
    return { ok: false, reason: "invalid-shop" };
  }
  if (!Number.isSafeInteger(now) || !Number.isFinite(new Date(now).getTime())) {
    return { ok: false, reason: "invalid-shop" };
  }
  if (!Number.isFinite(args.acceptTimeoutMinutes) || args.acceptTimeoutMinutes < 0
    || !Number.isSafeInteger(args.existingOrderCount) || args.existingOrderCount < 0
    || !Number.isSafeInteger(args.existingOrderCount + 1)) {
    return { ok: false, reason: "invalid-input" };
  }
  if (!input.customerName.trim()) return { ok: false, reason: "missing-name" };
  if (!isValidMyanmarPhone(input.phone)) return { ok: false, reason: "invalid-phone" };
  if (!input.address.trim()) return { ok: false, reason: "missing-address" };
  if (!isShopOpenNow(shop, now)) return { ok: false, reason: "shop-closed" };

  // Treat persisted cart contents as untrusted input: reject cross-shop,
  // malformed-quantity, and unknown-option lines before calculating totals.
  if (cart.shopId !== shop.id) return { ok: false, reason: "invalid-cart" };
  const orderItems = [];
  let itemCount = 0;
  let subtotal = 0;
  for (const line of cart.lines) {
    if (!line || typeof line !== "object" || typeof line.itemId !== "string"
      || !line.itemId || (line.note !== undefined && typeof line.note !== "string")
      || (line.option !== undefined && typeof line.option !== "string")) {
      return { ok: false, reason: "invalid-cart" };
    }
    const item = items.find((candidate) => candidate && typeof candidate === "object"
      && candidate.id === line.itemId);
    if (!item) return { ok: false, reason: "sold-out" };
    if (item.shopId !== shop.id) return { ok: false, reason: "invalid-cart" };
    if (!item.isAvailable) return { ok: false, reason: "sold-out" };
    if (typeof item.name !== "string" || !item.name.trim()
      || !Number.isSafeInteger(item.price) || item.price < 0
      || (item.options !== undefined && (!Array.isArray(item.options)
        || !item.options.every((option) => typeof option === "string")))) {
      return { ok: false, reason: "invalid-cart" };
    }
    if (!Number.isSafeInteger(line.qty) || line.qty < 1
      || (line.option !== undefined && !(item.options ?? []).includes(line.option))) {
      return { ok: false, reason: "invalid-cart" };
    }
    const unitPrice = unitPriceWithOption(item, line.option);
    const lineTotal = unitPrice * line.qty;
    if (!Number.isSafeInteger(unitPrice) || unitPrice < 0
      || !Number.isSafeInteger(lineTotal) || !Number.isSafeInteger(subtotal + lineTotal)
      || !Number.isSafeInteger(itemCount + line.qty)) {
      return { ok: false, reason: "invalid-cart" };
    }
    itemCount += line.qty;
    subtotal += lineTotal;
    orderItems.push({
      itemId: item.id,
      name: item.name,
      option: line.option,
      unitPrice,
      qty: line.qty,
      note: line.note?.trim() || undefined,
    });
  }

  // Money is stored as whole MMK values; reject corrupted fee/total data.
  if (!Number.isSafeInteger(subtotal + ward.deliveryFee)) {
    return { ok: false, reason: "invalid-cart" };
  }
  const deliveryFee = itemCount > 0 ? ward.deliveryFee : 0;
  const total = subtotal + deliveryFee;
  if (shop.minOrder && shop.minOrder > 0 && subtotal < shop.minOrder) {
    return { ok: false, reason: "below-minimum" };
  }
  const eta = etaMinutes(shop, ward);
  if (!Number.isSafeInteger(eta) || eta < 0) return { ok: false, reason: "invalid-shop" };
  const timeout = Math.max(1, Math.round(args.acceptTimeoutMinutes) || 10);
  const etaDeadline = now + eta * 60_000;
  const acceptDeadline = now + timeout * 60_000;
  if (!Number.isSafeInteger(etaDeadline) || !Number.isFinite(new Date(etaDeadline).getTime())
    || !Number.isSafeInteger(acceptDeadline) || !Number.isFinite(new Date(acceptDeadline).getTime())) {
    return { ok: false, reason: "invalid-input" };
  }

  const order: Order = {
    id: uid("order"),
    code: orderCode(now, args.existingOrderCount + 1),
    shopId: shop.id,
    shopName: shop.name,
    customerName: input.customerName.trim(),
    phone: normalizePhone(input.phone),
    wardId: ward.id,
    wardName: ward.name,
    address: input.address.trim(),
    landmark: input.landmark.trim(),
    note: input.note.trim(),
    paymentMethod: input.paymentMethod,
    items: orderItems,
    subtotal,
    deliveryFee,
    total,
    etaMinutes: eta,
    placedAt: now,
    etaDeadline,
    acceptDeadline,
    status: "pending",
    history: [{ status: "pending", at: now }],
  };
  return { ok: true, order };
}

/* ------------------------- Status transitions ------------------------ */

export type OrderAction = "accept" | "reject" | "preparing" | "ready" | "cancel";

const TRANSITIONS: Record<OrderAction, { from: OrderStatus[]; to: OrderStatus }> = {
  accept: { from: ["pending"], to: "accepted" },
  reject: { from: ["pending"], to: "rejected" },
  preparing: { from: ["accepted"], to: "preparing" },
  ready: { from: ["accepted", "preparing"], to: "ready" },
  cancel: { from: ["pending"], to: "cancelled" }, // customer cancel only while pending
};

export function canTransition(order: Order, action: OrderAction): boolean {
  return TRANSITIONS[action].from.includes(order.status);
}

export type TransitionResult =
  | { ok: true; order: Order }
  | { ok: false; reason: "invalid-transition" | "invalid-timestamp"; order: Order };

export function transitionOrder(
  order: Order,
  action: OrderAction,
  now = Date.now(),
  reason?: string,
): TransitionResult {
  if (!Number.isSafeInteger(now) || now < 0 || !Number.isFinite(new Date(now).getTime())) {
    return { ok: false, reason: "invalid-timestamp", order };
  }
  if (!canTransition(order, action)) return { ok: false, reason: "invalid-transition", order };
  const to = TRANSITIONS[action].to;
  // Milestone 3: a rider may be assigned early (while accepted/preparing).
  // When the shop then marks the order ready it goes straight to
  // "assigned" so the rider can pick up; readyAt records the kitchen time.
  const earlyAssigned = action === "ready" && !!order.riderId;
  const next: Order = {
    ...order,
    status: earlyAssigned ? "assigned" : to,
    readyAt: action === "ready" ? now : order.readyAt,
    history: [...order.history, { status: to, at: now, reason: reason?.trim() || undefined }],
    endReason:
      to === "rejected" || to === "cancelled"
        ? reason?.trim() || order.endReason
        : order.endReason,
  };
  return { ok: true, order: next };
}

/** Return an order only when its composite (order, shop) identity is unique. */
export function findUniqueOrder(orders: Order[], orderId: string, shopId: string): Order | undefined {
  if (!orderId?.trim() || !shopId?.trim()) return undefined;
  const matches = orders.filter((order) => order.id === orderId && order.shopId === shopId);
  return matches.length === 1 ? matches[0] : undefined;
}

export type OrderMutationResult =
  | { ok: true; orders: Order[] }
  | { ok: false; reason: "not-found" | "ambiguous" | "rejected"; orders: Order[] };

/**
 * Apply an action to the latest tenant-scoped order in the current state.
 * Returning null rejects the action. Missing/duplicate identities fail closed.
 */
export function mutateOrder(
  orders: Order[],
  orderId: string,
  shopId: string,
  update: (current: Order) => Order | null,
): OrderMutationResult {
  const matches = orders.filter((order) => order.id === orderId && order.shopId === shopId);
  if (matches.length === 0) return { ok: false, reason: "not-found", orders };
  if (matches.length !== 1) return { ok: false, reason: "ambiguous", orders };

  const current = matches[0];
  const next = update(current);
  if (!next || next.id !== orderId || next.shopId !== shopId) {
    return { ok: false, reason: "rejected", orders };
  }
  return {
    ok: true,
    orders: orders.map((order) => order === current ? next : order),
  };
}

export function replaceOrder(orders: Order[], next: Order): Order[] {
  const matches = orders.filter((order) => order.id === next.id && order.shopId === next.shopId);
  // A missing or duplicate tenant-scoped identity is ambiguous; preserve state.
  if (matches.length !== 1) return orders;
  let replaced = false;
  return orders.map((order) => {
    if (!replaced && order.id === next.id && order.shopId === next.shopId) {
      replaced = true;
      return next;
    }
    return order;
  });
}

/* ---------------------------- Auto-cancel ---------------------------- */

export const AUTO_CANCEL_REASON = "ဆိုင်က သတ်မှတ်အချိန်အတွင်း လက်မခံလို့ အလိုအလျောက် ပယ်လိုက်ပါတယ်";

/**
 * Pending orders past their accept deadline become cancelled.
 * Returns the (possibly unchanged) list plus the orders that just timed out.
 */
export function applyAutoCancel(
  orders: Order[],
  now = Date.now(),
): { orders: Order[]; timedOut: Order[] } {
  if (!Number.isSafeInteger(now) || now < 0 || !Number.isFinite(new Date(now).getTime())) {
    return { orders, timedOut: [] };
  }
  const identityCounts = new Map<string, number>();
  for (const order of orders) {
    const key = JSON.stringify([order.shopId, order.id]);
    identityCounts.set(key, (identityCounts.get(key) ?? 0) + 1);
  }
  const timedOut: Order[] = [];
  const next = orders.map((o) => {
    const identity = JSON.stringify([o.shopId, o.id]);
    const validDeadline = Number.isSafeInteger(o.acceptDeadline)
      && o.acceptDeadline >= 0
      && Number.isFinite(new Date(o.acceptDeadline).getTime());
    if (o.status === "pending" && identityCounts.get(identity) === 1
      && validDeadline && Array.isArray(o.history) && now > o.acceptDeadline) {
      const cancelled: Order = {
        ...o,
        status: "cancelled",
        endReason: AUTO_CANCEL_REASON,
        history: [...o.history, { status: "cancelled", at: now, reason: AUTO_CANCEL_REASON }],
      };
      timedOut.push(cancelled);
      return cancelled;
    }
    return o;
  });
  return { orders: timedOut.length ? next : orders, timedOut };
}

/* ------------------------------ Overdue ------------------------------ */

/**
 * Past the promised ETA and not yet delivered / ended. Milestone 3 extends
 * this through ready-unassigned, rider assigned, on-the-way and
 * delivery-failed, since the customer is still waiting in all of them.
 */
export function isOverdue(order: Order, now = Date.now()): boolean {
  return Number.isSafeInteger(now) && now >= 0
    && Number.isFinite(new Date(now).getTime())
    && Number.isSafeInteger(order.etaDeadline) && order.etaDeadline >= 0
    && Number.isFinite(new Date(order.etaDeadline).getTime())
    && isActiveOrder(order) && now > order.etaDeadline;
}

export function isActiveOrder(order: Order): boolean {
  return (
    order.status === "pending" || order.status === "accepted" ||
    order.status === "preparing" || order.status === "ready" ||
    order.status === "assigned" || order.status === "picked_up" ||
    order.status === "delivery_failed"
  );
}

/** Ready at the shop but no rider assigned yet — admin must act. */
export function isUnassignedReady(order: Order): boolean {
  return order.status === "ready" && !order.riderId;
}

/* ------------------------------ Reorder ------------------------------ */

export interface ReorderResult {
  ok: boolean;
  reason?: "other-shop" | "shop-closed" | "nothing-available";
  cart: Cart;
  added: number;
  skipped: string[]; // item names that could not be re-added
}

/**
 * Add a past order's items back to the cart, respecting the one-shop rule,
 * closed shops and sold-out items (skipped, reported by name).
 */
export function reorderToCart(
  order: Order,
  cart: Cart,
  shops: Shop[],
  items: MenuItem[],
): ReorderResult {
  const shop = shops.find((s) => s.id === order.shopId);
  if (!shop || !isShopOpenNow(shop)) {
    return { ok: false, reason: "shop-closed", cart, added: 0, skipped: order.items.map((i) => i.name) };
  }
  if (cart.shopId && cart.shopId !== shop.id && cart.lines.length > 0) {
    return { ok: false, reason: "other-shop", cart, added: 0, skipped: [] };
  }
  let next = cart.shopId === shop.id ? cart : clearCart();
  let added = 0;
  const skipped: string[] = [];
  for (const line of order.items) {
    const item = items.find((i) => i.id === line.itemId);
    if (!item || !item.isAvailable) {
      skipped.push(line.name);
      continue;
    }
    // Never silently downgrade a historical option to the base item: that can
    // change what the customer receives. Skip the line and report it instead.
    if (line.option && !item.options?.includes(line.option)) {
      skipped.push(line.name);
      continue;
    }
    const r = addToCart(next, shop, item, line.qty, line.option, line.note);
    if (r.ok) {
      next = r.cart;
      added += line.qty;
    } else {
      skipped.push(line.name);
    }
  }
  if (added === 0) return { ok: false, reason: "nothing-available", cart, added: 0, skipped };
  return { ok: true, cart: next, added, skipped };
}

/* ------------------------------ Filtering ---------------------------- */

export interface OrderFilter {
  status?: OrderStatus | "all" | "active" | "overdue" | "unassigned-ready";
  wardId?: string | "all";
  shopId?: string | "all";
  riderId?: string | "all";
  query?: string;
}

export function filterOrders(orders: Order[], filter: OrderFilter, now = Date.now()): Order[] {
  const q = (filter.query ?? "").trim().toLowerCase();
  return orders
    .filter((o) => {
      if (filter.status && filter.status !== "all") {
        if (filter.status === "active" && !isActiveOrder(o)) return false;
        else if (filter.status === "overdue" && !isOverdue(o, now)) return false;
        else if (filter.status === "unassigned-ready" && !isUnassignedReady(o)) return false;
        else if (filter.status !== "active" && filter.status !== "overdue" && filter.status !== "unassigned-ready" && o.status !== filter.status) return false;
      }
      if (filter.wardId && filter.wardId !== "all" && o.wardId !== filter.wardId) return false;
      if (filter.shopId && filter.shopId !== "all" && o.shopId !== filter.shopId) return false;
      if (filter.riderId && filter.riderId !== "all" && o.riderId !== filter.riderId) return false;
      if (q) {
        const hay = `${o.code} ${o.phone} ${o.customerName} ${o.shopName} ${o.riderName ?? ""} ${o.riderPhone ?? ""}`.toLowerCase();
        if (!hay.includes(q) && !normalizePhone(q) /* keep */) return false;
        if (!hay.includes(q) && !o.phone.includes(normalizePhone(q))) return false;
      }
      return true;
    })
    .slice()
    .sort((a, b) => b.placedAt - a.placedAt);
}

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cod: "အိမ်ရောက်မှ ငွေချေ (COD)",
  kbzpay: "KBZPay",
  wave: "Wave Money",
};

export const STATUS_LABELS: Record<OrderStatus, string> = {
  pending: "ဆိုင်လက်ခံရန် စောင့်နေသည်",
  accepted: "ဆိုင်က လက်ခံပြီး",
  preparing: "ပြင်ဆင်နေသည်",
  ready: "ယူရန် အသင့်ဖြစ်ပြီ",
  assigned: "Rider ပေးပြီး — လာယူရန်",
  picked_up: "Rider ယူပြီး — ပို့ဆောင်နေသည်",
  delivered: "ပို့ဆောင်ပြီး",
  delivery_failed: "ပို့လို့မရခဲ့ပါ",
  rejected: "ဆိုင်က ငြင်းလိုက်သည်",
  cancelled: "ပယ်လိုက်သည်",
};
