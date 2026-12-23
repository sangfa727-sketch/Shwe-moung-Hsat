import type { MenuItem, Order, Shop } from "./types";
import { formatMMK, uid } from "./logic";

export {
  isShopOpenNow, optionDelta, parseTimeToMinutes, shopOpenState,
  unitPriceWithOption, type ShopOpenState,
} from "./logic";
import { PAYMENT_LABELS, STATUS_LABELS, transitionOrder } from "./order-logic";

/**
 * Section 1 — shop-owner pure logic (unit-tested, no React).
 * Everything here works on-device; the same shapes are documented in
 * docs/UI_FUNCTION_SPEC.md for the later backend build.
 */

/** A saved shop must reference a Ward that still exists in the current dataset. */
export function isValidShopWard(wardId: string, wards: readonly { id: string }[]): boolean {
  return !!wardId && wards.some((ward) => ward.id === wardId);
}

export const WEEKDAY_LABELS = [
  "တနင်္ဂနွေ", "တနင်္လာ", "အင်္ဂါ", "ဗုဒ္ဓဟူး", "ကြာသပတေး", "သောကြာ", "စနေ",
];

/* ------------------------- Options with price ------------------------ */

export interface OptionDraft { name: string; delta: number }

export type OptionsResult =
  | { ok: true; options: string[]; optionPrices: Record<string, number> }
  | { ok: false; reason: "duplicate" | "negative" | "invalid-delta" | "too-many" };

/** Clean owner-entered options: trim, drop blanks, guard dupes/negatives. */
export function buildOptions(drafts: OptionDraft[]): OptionsResult {
  const options: string[] = [];
  const optionPrices: Record<string, number> = {};
  for (const d of drafts) {
    const name = d.name.trim();
    if (!name) continue;
    if (options.includes(name)) return { ok: false, reason: "duplicate" };
    if (!Number.isSafeInteger(d.delta)) return { ok: false, reason: "invalid-delta" };
    if (d.delta < 0) return { ok: false, reason: "negative" };
    options.push(name);
    if (d.delta > 0) optionPrices[name] = Math.round(d.delta);
  }
  if (options.length > 8) return { ok: false, reason: "too-many" };
  return { ok: true, options, optionPrices };
}

/* --------------------------- Menu categories -------------------------- */

/**
 * Ordered category list for a shop: the owner's saved order first, then
 * any category items use that is not in the list (older data), in the
 * order items first appear. Empty saved categories stay visible so the
 * owner can add items into them.
 */
export function listCategories(shop: Shop, items: MenuItem[]): string[] {
  const out: string[] = [];
  for (const c of shop.menuCategories ?? []) {
    const name = c.trim();
    if (name && !out.includes(name)) out.push(name);
  }
  for (const i of items) {
    if (i.shopId !== shop.id) continue;
    const name = (i.category || "အခြား").trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

export type CategoryResult =
  | { ok: true; shop: Shop; items: MenuItem[] }
  | { ok: false; reason: "empty" | "duplicate" | "in-use" | "not-found"; shop: Shop; items: MenuItem[] };

export function addCategory(shop: Shop, items: MenuItem[], rawName: string): CategoryResult {
  const name = rawName.trim();
  if (!name) return { ok: false, reason: "empty", shop, items };
  if (listCategories(shop, items).includes(name)) {
    return { ok: false, reason: "duplicate", shop, items };
  }
  return { ok: true, shop: { ...shop, menuCategories: [...listCategories(shop, items), name] }, items };
}

/** Rename updates the saved order and every item using the old name. */
export function renameCategory(
  shop: Shop, items: MenuItem[], from: string, rawTo: string,
): CategoryResult {
  const to = rawTo.trim();
  if (!to) return { ok: false, reason: "empty", shop, items };
  const cats = listCategories(shop, items);
  if (!cats.includes(from)) return { ok: false, reason: "not-found", shop, items };
  if (to !== from && cats.includes(to)) return { ok: false, reason: "duplicate", shop, items };
  return {
    ok: true,
    shop: { ...shop, menuCategories: cats.map((c) => (c === from ? to : c)) },
    items: items.map((i) =>
      i.shopId === shop.id && (i.category || "အခြား").trim() === from ? { ...i, category: to } : i),
  };
}

/** Delete is guarded: a category still holding items cannot be removed. */
export function deleteCategory(shop: Shop, items: MenuItem[], name: string): CategoryResult {
  const cats = listCategories(shop, items);
  if (!cats.includes(name)) return { ok: false, reason: "not-found", shop, items };
  if (items.some((i) => i.shopId === shop.id && (i.category || "အခြား").trim() === name)) {
    return { ok: false, reason: "in-use", shop, items };
  }
  return { ok: true, shop: { ...shop, menuCategories: cats.filter((c) => c !== name) }, items };
}

/** Move a category one step up (-1) or down (+1) in the saved order. */
export function moveCategory(shop: Shop, items: MenuItem[], name: string, dir: -1 | 1): Shop {
  const cats = listCategories(shop, items);
  const idx = cats.indexOf(name);
  const swap = idx + dir;
  if (idx < 0 || swap < 0 || swap >= cats.length) return shop;
  const next = cats.slice();
  [next[idx], next[swap]] = [next[swap], next[idx]];
  return { ...shop, menuCategories: next };
}

/* ------------------------------ Menu items ---------------------------- */

/** Duplicate an item as a fresh, non-demo copy the owner can tweak. */
export function duplicateItem(item: MenuItem, newId = uid("item")): MenuItem {
  return {
    ...item,
    id: newId,
    name: `${item.name} (မိတ္တူ)`,
    options: item.options ? [...item.options] : undefined,
    optionPrices: item.optionPrices ? { ...item.optionPrices } : undefined,
    isDemo: undefined,
  };
}

/** Bulk available / sold-out for one shop (optionally one category). */
export function bulkSetAvailable(
  items: MenuItem[], shopId: string, available: boolean, category?: string,
): MenuItem[] {
  return items.map((i) => {
    if (i.shopId !== shopId) return i;
    if (category && (i.category || "အခြား").trim() !== category.trim()) return i;
    return i.isAvailable === available ? i : { ...i, isAvailable: available };
  });
}

/** Owner menu search + category filter (name/description/category). */
export function filterMenuItems(
  items: MenuItem[], shopId: string, query: string, category: string,
): MenuItem[] {
  const q = query.trim().toLowerCase();
  return items.filter((i) => {
    if (i.shopId !== shopId) return false;
    if (category !== "အားလုံး" && (i.category || "အခြား").trim() !== category) return false;
    if (!q) return true;
    return `${i.name} ${i.description} ${i.category}`.toLowerCase().includes(q);
  });
}

/* ------------------------- Accept with prep time ---------------------- */

export const PREP_EXTRA_CHOICES = [0, 5, 10, 15] as const;

/**
 * Accept a pending order, optionally adding prep minutes. The promised
 * ETA moves by the same amount so customer/rider see one honest time.
 */
export function acceptWithPrep(
  order: Order, extraMinutes: number, now = Date.now(),
): { ok: true; order: Order } | { ok: false; order: Order } {
  if (!Number.isFinite(extraMinutes)
    || !Number.isSafeInteger(order.acceptDeadline) || order.acceptDeadline < 0
    || !Number.isFinite(new Date(order.acceptDeadline).getTime())
    || now > order.acceptDeadline
    || !Number.isSafeInteger(order.etaMinutes) || order.etaMinutes < 0
    || !Number.isSafeInteger(order.etaDeadline) || order.etaDeadline < 0
    || !Number.isFinite(new Date(order.etaDeadline).getTime())) {
    return { ok: false, order };
  }
  const extra = Math.max(0, Math.min(60, Math.round(extraMinutes)));
  const nextEtaMinutes = order.etaMinutes + extra;
  const nextEtaDeadline = order.etaDeadline + extra * 60_000;
  if (!Number.isSafeInteger(nextEtaMinutes)
    || !Number.isSafeInteger(nextEtaDeadline)
    || !Number.isFinite(new Date(nextEtaDeadline).getTime())) {
    return { ok: false, order };
  }
  const r = transitionOrder(order, "accept", now,
    extra > 0 ? `ပြင်ဆင်ချိန် +${extra} မိနစ်` : undefined);
  if (!r.ok) return { ok: false, order };
  return {
    ok: true,
    order: {
      ...r.order,
      prepExtraMinutes: extra || undefined,
      etaMinutes: nextEtaMinutes,
      etaDeadline: nextEtaDeadline,
    },
  };
}

/** Seconds left to accept (for the countdown); negative when passed. */
export function acceptSecondsLeft(order: Order, now = Date.now()): number {
  return Math.floor((order.acceptDeadline - now) / 1000);
}

export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, totalSeconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/* --------------------------- Owner order groups ----------------------- */

export type OwnerOrderGroup = "new" | "kitchen" | "ready" | "delivering" | "done";

export const OWNER_GROUP_LABELS: Record<OwnerOrderGroup, string> = {
  new: "Order အသစ် — လက်ခံရန်",
  kitchen: "ပြင်ဆင်ရန်",
  ready: "အသင့်ဖြစ်ပြီ — Rider စောင့်နေသည်",
  delivering: "ပို့ဆောင်နေသည်",
  done: "ပြီးဆုံးပြီး",
};

export function ownerOrderGroup(order: Order): OwnerOrderGroup {
  switch (order.status) {
    case "pending": return "new";
    case "accepted": case "preparing": return "kitchen";
    case "ready": case "assigned": return "ready";
    case "picked_up": case "delivery_failed": return "delivering";
    default: return "done";
  }
}

/** Upsert only inside the active shop; cross-shop ID collisions fail closed. */
export function upsertShopMenuItem(items: MenuItem[], shopId: string, nextItem: MenuItem): MenuItem[] {
  if (!shopId || nextItem.shopId !== shopId || !nextItem.id) return items;
  const ownIndex = items.findIndex((item) => item.id === nextItem.id && item.shopId === shopId);
  if (ownIndex === -1 && items.some((item) => item.id === nextItem.id)) return items;
  if (ownIndex === -1) return [...items, nextItem];
  const next = items.slice();
  next[ownIndex] = nextItem;
  return next;
}

/** Patch the latest matching item without replacing unrelated fields from a stale UI snapshot. */
export function patchShopMenuItem(
  items: MenuItem[],
  shopId: string,
  itemId: string,
  patch: Partial<Omit<MenuItem, "id" | "shopId">>,
): MenuItem[] {
  if (!shopId || !itemId) return items;
  const index = items.findIndex((item) => item.id === itemId && item.shopId === shopId);
  if (index < 0) return items;
  const next = items.slice();
  next[index] = { ...items[index], ...patch, id: itemId, shopId };
  return next;
}


/** Replace an edited menu item only if its source snapshot is still current. */
export function replaceShopMenuItemIfUnchanged(
  items: MenuItem[],
  shopId: string,
  expectedItem: MenuItem,
  nextItem: MenuItem,
): MenuItem[] {
  if (!shopId || expectedItem.shopId !== shopId || nextItem.shopId !== shopId
    || !expectedItem.id || nextItem.id !== expectedItem.id) return items;
  const index = items.findIndex((item) => item.id === expectedItem.id && item.shopId === shopId);
  if (index < 0 || JSON.stringify(items[index]) !== JSON.stringify(expectedItem)) return items;
  const next = items.slice();
  next[index] = nextItem;
  return next;
}

/** Delete only the matching shop's record, preserving other tenants even on ID collision. */
export function deleteShopMenuItem(items: MenuItem[], shopId: string, itemId: string): MenuItem[] {
  if (!shopId || !itemId) return items;
  return items.filter((item) => item.id !== itemId || item.shopId !== shopId);
}

/** Upsert a shop only when its owner identity and existing tenant ownership match. */
export function upsertOwnerShop(
  shops: Shop[],
  nextShop: Shop,
  ownerId: string,
  allowedShopIds: string[] = [],
): Shop[] {
  if (!ownerId || !nextShop.id) return shops;
  const existingIndex = shops.findIndex((shop) => shop.id === nextShop.id);
  const isLinkedLegacyShop = existingIndex >= 0
    && allowedShopIds.includes(nextShop.id)
    && !nextShop.ownerId;
  if (nextShop.ownerId !== ownerId && !isLinkedLegacyShop) return shops;
  if (existingIndex === -1) return [...shops, { ...nextShop, ownerId }];
  const existing = shops[existingIndex];
  if (existing.ownerId !== ownerId && !allowedShopIds.includes(existing.id)) return shops;
  const next = shops.slice();
  next[existingIndex] = { ...nextShop, ownerId };
  return next;
}

/** Resolve an order only inside the active shop's tenant scope. */
export function findOwnerOrder(orders: Order[], shopId: string, orderId: string): Order | undefined {
  const matches = orders.filter((order) => order.id === orderId && order.shopId === shopId);
  return matches.length === 1 ? matches[0] : undefined;
}

/** Grouped, newest first inside each group; groups in work order. */
export function groupOwnerOrders(orders: Order[], shopId: string):
  { group: OwnerOrderGroup; orders: Order[] }[] {
  const mine = orders
    .filter((o) => o.shopId === shopId)
    .slice()
    .sort((a, b) => b.placedAt - a.placedAt);
  const order: OwnerOrderGroup[] = ["new", "kitchen", "ready", "delivering", "done"];
  return order
    .map((group) => ({ group, orders: mine.filter((o) => ownerOrderGroup(o) === group) }))
    .filter((g) => g.orders.length > 0);
}

/* ------------------------------ Sales --------------------------------- */

function sameDay(a: number, b: number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

export interface OwnerTodaySummary {
  ordersToday: number;      // placed today (any status)
  pending: number;
  kitchen: number;          // accepted + preparing
  ready: number;            // ready + assigned (waiting pickup)
  deliveredToday: number;
  salesToday: number;       // food subtotal of orders delivered today
}

export function ownerTodaySummary(orders: Order[], shopId: string, now = Date.now()): OwnerTodaySummary {
  const mine = orders.filter((o) => o.shopId === shopId);
  const deliveredToday = mine.filter(
    (o) => o.status === "delivered" && o.deliveredAt && sameDay(o.deliveredAt, now));
  return {
    ordersToday: mine.filter((o) => sameDay(o.placedAt, now)).length,
    pending: mine.filter((o) => o.status === "pending").length,
    kitchen: mine.filter((o) => o.status === "accepted" || o.status === "preparing").length,
    ready: mine.filter((o) => o.status === "ready" || o.status === "assigned").length,
    deliveredToday: deliveredToday.length,
    salesToday: deliveredToday.reduce((a, o) => a + o.subtotal, 0),
  };
}

export interface DaySales {
  dayStart: number;
  label: string; // e.g. "19/12"
  delivered: number;
  sales: number; // food subtotal delivered that day
}

/** Last `days` days (oldest first, today last), by delivered date. */
export function salesByDay(orders: Order[], shopId: string, days = 7, now = Date.now()): DaySales[] {
  const mine = orders.filter((o) => o.shopId === shopId && o.status === "delivered" && o.deliveredAt);
  const out: DaySales[] = [];
  for (let back = days - 1; back >= 0; back--) {
    const d = new Date(now);
    d.setDate(d.getDate() - back);
    const dayOrders = mine.filter((o) => sameDay(o.deliveredAt!, d.getTime()));
    out.push({
      dayStart: new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(),
      label: `${d.getDate()}/${d.getMonth() + 1}`,
      delivered: dayOrders.length,
      sales: dayOrders.reduce((a, o) => a + o.subtotal, 0),
    });
  }
  return out;
}

export interface TopItem { name: string; qty: number; amount: number }

/** Best sellers by qty among delivered orders since `sinceTs`. */
export function topItems(orders: Order[], shopId: string, sinceTs: number, limit = 5): TopItem[] {
  const byName = new Map<string, TopItem>();
  for (const o of orders) {
    if (o.shopId !== shopId || o.status !== "delivered" || !o.deliveredAt || o.deliveredAt < sinceTs) continue;
    for (const i of o.items) {
      const cur = byName.get(i.name) ?? { name: i.name, qty: 0, amount: 0 };
      cur.qty += i.qty;
      cur.amount += i.unitPrice * i.qty;
      byName.set(i.name, cur);
    }
  }
  return [...byName.values()]
    .sort((a, b) => b.qty - a.qty || b.amount - a.amount)
    .slice(0, limit);
}

export interface OwnerSettlement {
  delivered: number;
  itemsSubtotal: number;
  deliveryFees: number;      // shown separately; ownership undecided
  codCollected: number;      // cash riders collected for this shop today
  kbzpayAmount: number;
  waveAmount: number;
  commissionPercent: number | null;
  commission: number | null; // null = rate not set yet, never invented
  netAfterCommission: number | null;
}

/** Read-only own-shop settlement for one day (delivered orders). */
export function ownerSettlement(
  orders: Order[], shopId: string, dayTs: number, commissionPercent: number | null,
): OwnerSettlement {
  const day = orders.filter(
    (o) => o.shopId === shopId && o.status === "delivered" && o.deliveredAt && sameDay(o.deliveredAt, dayTs));
  const itemsSubtotal = day.reduce((a, o) => a + o.subtotal, 0);
  const commission = commissionPercent === null
    ? null
    : Math.round(itemsSubtotal * commissionPercent / 100);
  return {
    delivered: day.length,
    itemsSubtotal,
    deliveryFees: day.reduce((a, o) => a + o.deliveryFee, 0),
    codCollected: day.reduce((a, o) => a + (o.codCollected ?? 0), 0),
    kbzpayAmount: day.filter((o) => o.paymentMethod === "kbzpay").reduce((a, o) => a + o.total, 0),
    waveAmount: day.filter((o) => o.paymentMethod === "wave").reduce((a, o) => a + o.total, 0),
    commissionPercent,
    commission,
    netAfterCommission: commission === null ? null : itemsSubtotal - commission,
  };
}

/* --------------------------- Copy order summary ------------------------ */

function clock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Plain-text order summary the owner can paste anywhere (chat, notes). */
export function orderSummaryText(order: Order): string {
  const lines = [
    `Order ${order.code} · ${order.shopName}`,
    `အခြေအနေ: ${STATUS_LABELS[order.status]}`,
    ...order.items.map((i) =>
      `• ${i.name}${i.option ? ` (${i.option})` : ""} × ${i.qty} — ${formatMMK(i.unitPrice * i.qty)}`),
    `အစားအစာ: ${formatMMK(order.subtotal)}`,
    `ပို့ဆောင်ခ (${order.wardName}): ${formatMMK(order.deliveryFee)}`,
    `စုစုပေါင်း: ${formatMMK(order.total)} · ${PAYMENT_LABELS[order.paymentMethod]}`,
    `Customer: ${order.customerName} · ${order.phone}`,
    `လိပ်စာ: ${order.address}${order.landmark ? ` (${order.landmark})` : ""} · ${order.wardName}`,
  ];
  if (order.note) lines.push(`မှတ်ချက်: ${order.note}`);
  if (order.prepExtraMinutes) lines.push(`ပြင်ဆင်ချိန် ထပ်တိုး: +${order.prepExtraMinutes} မိနစ်`);
  lines.push(`ရောက်ရမည့်အချိန်: ${clock(order.etaDeadline)} အတွင်း`);
  return lines.join("\n");
}
