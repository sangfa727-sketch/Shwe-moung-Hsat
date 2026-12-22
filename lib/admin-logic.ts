import type { AppState, Order, OrderStatus, Rider, Shop, Ward } from "./types";
import { isActiveOrder, isOverdue, isUnassignedReady, STATUS_LABELS } from "./order-logic";
import { assignRider, canAssignRider, sameLocalDay } from "./rider-logic";

/**
 * Section 2 (admin) pure logic: dashboard, attention queue, bulk assign,
 * admin cancel, shop suspension/deletion guards, ward reorder, settlement
 * paid marks, date-range reports and JSON backup validation.
 * Everything here is derived from real orders/state — nothing invented.
 */

/* ------------------------------ Dashboard ------------------------------ */

export type AttentionKind = "failed" | "unassigned" | "overdue" | "pending-long";

export interface AttentionItem {
  order: Order;
  kind: AttentionKind;
  label: string;
}

export interface AdminDashboard {
  ordersToday: number;
  deliveredToday: number;
  cancelledToday: number; // cancelled + rejected placed today
  /** Delivered-today money, split honestly: COD cash vs prepaid total. */
  codToday: number;
  prepaidToday: number; // KBZPay + Wave order totals delivered today
  revenueToday: number; // codToday + prepaidToday
  pending: number;
  attention: AttentionItem[];
}

/** Pending this long (or this close to auto-cancel) needs a nudge. */
export function isPendingTooLong(order: Order, now = Date.now()): boolean {
  if (order.status !== "pending") return false;
  return now - order.placedAt >= 5 * 60_000 || order.acceptDeadline - now <= 2 * 60_000;
}

export function attentionQueue(orders: Order[], now = Date.now()): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const o of orders) {
    if (o.status === "delivery_failed") {
      items.push({ order: o, kind: "failed", label: "ပို့လို့မရခဲ့ — ပြန်ပို့/ပယ် ဆုံးဖြတ်ရန်" });
    } else if (isUnassignedReady(o)) {
      items.push({ order: o, kind: "unassigned", label: "အသင့်ဖြစ်ပြီး Rider မပေးရသေး" });
    } else if (isOverdue(o, now)) {
      items.push({ order: o, kind: "overdue", label: "သတ်မှတ်ချိန် ကျော်နေသည်" });
    } else if (isPendingTooLong(o, now)) {
      items.push({ order: o, kind: "pending-long", label: "ဆိုင်လက်ခံရန် ကြာနေသည်" });
    }
  }
  const rank: Record<AttentionKind, number> = { failed: 0, unassigned: 1, overdue: 2, "pending-long": 3 };
  return items.sort((a, b) => rank[a.kind] - rank[b.kind] || a.order.etaDeadline - b.order.etaDeadline);
}

export function adminDashboard(orders: Order[], now = Date.now()): AdminDashboard {
  const placedToday = orders.filter((o) => sameLocalDay(o.placedAt, now));
  const deliveredToday = orders.filter(
    (o) => o.status === "delivered" && o.deliveredAt && sameLocalDay(o.deliveredAt, now),
  );
  const codToday = deliveredToday
    .filter((o) => o.paymentMethod === "cod")
    .reduce((a, o) => a + (o.codCollected ?? o.total), 0);
  const prepaidToday = deliveredToday
    .filter((o) => o.paymentMethod !== "cod")
    .reduce((a, o) => a + o.total, 0);
  return {
    ordersToday: placedToday.length,
    deliveredToday: deliveredToday.length,
    cancelledToday: placedToday.filter((o) => o.status === "cancelled" || o.status === "rejected").length,
    codToday,
    prepaidToday,
    revenueToday: codToday + prepaidToday,
    pending: orders.filter((o) => o.status === "pending").length,
    attention: attentionQueue(orders, now),
  };
}

export interface DayCount { dayTs: number; label: string; orders: number; delivered: number; revenue: number }

const DAY_LABELS = ["နွေ", "လာ", "င်္ဂါ", "ဟူး", "ကြာ", "သော", "နေ"];

/** Last `days` days (oldest → today): placed orders + delivered revenue. */
export function adminSalesByDay(orders: Order[], days = 7, now = Date.now()): DayCount[] {
  const out: DayCount[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    const ts = d.getTime();
    const delivered = orders.filter(
      (o) => o.status === "delivered" && o.deliveredAt && sameLocalDay(o.deliveredAt, ts),
    );
    out.push({
      dayTs: ts,
      label: i === 0 ? "ဒီနေ့" : DAY_LABELS[d.getDay()],
      orders: orders.filter((o) => sameLocalDay(o.placedAt, ts)).length,
      delivered: delivered.length,
      revenue: delivered.reduce(
        (a, o) => a + (o.paymentMethod === "cod" ? (o.codCollected ?? o.total) : o.total), 0),
    });
  }
  return out;
}

export interface TopShop { shopId: string; shopName: string; orders: number; sales: number }

/** Shops ranked by delivered food subtotal in the last `days` days. */
export function topShops(orders: Order[], days = 7, limit = 5, now = Date.now()): TopShop[] {
  const since = now - days * 24 * 60 * 60_000;
  const map = new Map<string, TopShop>();
  for (const o of orders) {
    if (o.status !== "delivered" || !o.deliveredAt || o.deliveredAt < since) continue;
    const row = map.get(o.shopId) ?? { shopId: o.shopId, shopName: o.shopName, orders: 0, sales: 0 };
    row.orders += 1;
    row.sales += o.subtotal;
    map.set(o.shopId, row);
  }
  return [...map.values()].sort((a, b) => b.sales - a.sales).slice(0, limit);
}

/* --------------------------- Orders: admin ops -------------------------- */

export type AdminOrderGroup = "attention" | "active" | "done" | "ended";

export const ADMIN_GROUP_LABELS: Record<AdminOrderGroup, string> = {
  attention: "ဆုံးဖြတ်ပေးရန်",
  active: "ဆောင်ရွက်ဆဲ",
  done: "ပို့ဆောင်ပြီး",
  ended: "ပယ်/ငြင်းထားသည်",
};

export function adminOrderGroup(order: Order, now = Date.now()): AdminOrderGroup {
  if (order.status === "delivery_failed" || isUnassignedReady(order) || isOverdue(order, now)) return "attention";
  if (isActiveOrder(order)) return "active";
  if (order.status === "delivered") return "done";
  return "ended";
}

/** Group preserving input order inside each group; empty groups omitted. */
export function groupAdminOrders(
  orders: Order[], now = Date.now(),
): { group: AdminOrderGroup; label: string; orders: Order[] }[] {
  const order: AdminOrderGroup[] = ["attention", "active", "done", "ended"];
  return order
    .map((g) => ({ group: g, label: ADMIN_GROUP_LABELS[g], orders: orders.filter((o) => adminOrderGroup(o, now) === g) }))
    .filter((g) => g.orders.length > 0);
}

/** Date-range filter on placedAt (inclusive local days). */
export function filterByDateRange(orders: Order[], fromTs: number | null, toTs: number | null): Order[] {
  return orders.filter((o) => {
    if (fromTs !== null) {
      const from = new Date(fromTs); from.setHours(0, 0, 0, 0);
      if (o.placedAt < from.getTime()) return false;
    }
    if (toTs !== null) {
      const to = new Date(toTs); to.setHours(23, 59, 59, 999);
      if (o.placedAt > to.getTime()) return false;
    }
    return true;
  });
}

/** Resolve a Rider only when its ID is unique; malformed duplicate identities fail closed. */
export function findUniqueRider(riders: Rider[], riderId: string): Rider | undefined {
  if (!riderId?.trim()) return undefined;
  const matches = riders.filter((rider) => rider.id === riderId);
  return matches.length === 1 ? matches[0] : undefined;
}

export interface BulkAssignResult { orders: Order[]; assigned: number; skipped: string[] }

/** Assign one rider to many orders; ambiguous order IDs and ineligible rows fail closed. */
export function bulkAssignRider(
  orders: Order[], orderIds: string[], rider: Rider, now = Date.now(),
): BulkAssignResult {
  let assigned = 0;
  const skipped: string[] = [];
  const idSet = new Set(orderIds);
  const counts = new Map<string, number>();
  for (const order of orders) counts.set(order.id, (counts.get(order.id) ?? 0) + 1);
  const next = orders.map((o) => {
    if (!idSet.has(o.id)) return o;
    if (counts.get(o.id) !== 1 || !canAssignRider(o) || o.riderId === rider.id) {
      skipped.push(o.code);
      return o;
    }
    const r = assignRider(o, rider, now);
    if (!r.ok) { skipped.push(o.code); return o; }
    assigned += 1;
    return r.order;
  });
  return { orders: next, assigned, skipped };
}

/** Admin may cancel any active order except one already picked up. */
export function canAdminCancel(order: Order): boolean {
  return ["pending", "accepted", "preparing", "ready", "assigned", "delivery_failed"].includes(order.status);
}

export type AdminCancelResult =
  | { ok: true; order: Order }
  | { ok: false; reason: "invalid" | "reason-required"; order: Order };

export function adminCancelOrder(order: Order, reason: string, now = Date.now()): AdminCancelResult {
  if (!canAdminCancel(order)) return { ok: false, reason: "invalid", order };
  const r = reason.trim();
  if (!r) return { ok: false, reason: "reason-required", order };
  return {
    ok: true,
    order: {
      ...order, status: "cancelled", endReason: r,
      history: [...order.history, { status: "cancelled", at: now, reason: r }],
    },
  };
}

/* ------------------------------ Shops ---------------------------------- */

export interface ShopStats {
  ordersToday: number;
  pending: number;
  deliveredToday: number;
  salesToday: number; // delivered food subtotal today
  menuCount: number;
  soldOutCount: number;
}

export function shopStats(state: Pick<AppState, "orders" | "items">, shopId: string, now = Date.now()): ShopStats {
  const orders = state.orders.filter((o) => o.shopId === shopId);
  const deliveredToday = orders.filter(
    (o) => o.status === "delivered" && o.deliveredAt && sameLocalDay(o.deliveredAt, now));
  const items = state.items.filter((i) => i.shopId === shopId);
  return {
    ordersToday: orders.filter((o) => sameLocalDay(o.placedAt, now)).length,
    pending: orders.filter((o) => o.status === "pending").length,
    deliveredToday: deliveredToday.length,
    salesToday: deliveredToday.reduce((a, o) => a + o.subtotal, 0),
    menuCount: items.length,
    soldOutCount: items.filter((i) => !i.isAvailable).length,
  };
}

export type DeleteShopResult =
  | { ok: true; shops: Shop[]; items: AppState["items"] }
  | { ok: false; reason: "has-orders" | "not-found" };

/** A shop with any order history cannot be deleted (suspend instead);
 *  a never-ordered shop deletes together with its menu items. */
export function deleteShop(state: Pick<AppState, "shops" | "items" | "orders">, shopId: string): DeleteShopResult {
  if (!state.shops.some((s) => s.id === shopId)) return { ok: false, reason: "not-found" };
  if (state.orders.some((o) => o.shopId === shopId)) return { ok: false, reason: "has-orders" };
  return {
    ok: true,
    shops: state.shops.filter((s) => s.id !== shopId),
    items: state.items.filter((i) => i.shopId !== shopId),
  };
}

export function setShopSuspended(shop: Shop, suspended: boolean, reason = ""): Shop {
  return suspended
    ? { ...shop, isSuspended: true, suspendReason: reason.trim() || undefined }
    : { ...shop, isSuspended: false, suspendReason: undefined };
}

/* ------------------------------ Wards ---------------------------------- */

export function moveWard(wards: Ward[], wardId: string, dir: -1 | 1): Ward[] {
  const idx = wards.findIndex((w) => w.id === wardId);
  const swap = idx + dir;
  if (idx < 0 || swap < 0 || swap >= wards.length) return wards;
  const next = wards.slice();
  [next[idx], next[swap]] = [next[swap], next[idx]];
  return next;
}

/* ------------------------- Settlement paid marks ------------------------ */

export function settlementMarkKey(dateKey: string, kind: "shop" | "rider", id: string): string {
  return `${dateKey}|${kind}|${id}`;
}

export function toggleSettlementMark(
  marks: Record<string, { paidAt: number }> | undefined,
  key: string,
  now = Date.now(),
): Record<string, { paidAt: number }> {
  const next = { ...(marks ?? {}) };
  if (next[key]) delete next[key];
  else next[key] = { paidAt: now };
  return next;
}

/* ------------------------------- Reports -------------------------------- */

export interface RangeReport {
  fromTs: number;
  toTs: number;
  placed: number;
  delivered: number;
  cancelled: number; // cancelled + rejected
  foodSubtotal: number; // delivered only
  deliveryFees: number; // delivered only
  codCollected: number;
  prepaid: number; // KBZPay + Wave delivered totals
  byStatus: { status: OrderStatus; label: string; count: number }[];
  byWard: { wardName: string; placed: number; delivered: number; sales: number }[];
  byShop: { shopName: string; placed: number; delivered: number; sales: number }[];
}

export function reportForRange(orders: Order[], fromTs: number, toTs: number): RangeReport {
  const inRange = filterByDateRange(orders, fromTs, toTs);
  const delivered = inRange.filter((o) => o.status === "delivered");
  const statuses = Object.keys(STATUS_LABELS) as OrderStatus[];
  const group = (key: (o: Order) => string) => {
    const map = new Map<string, { placed: number; delivered: number; sales: number }>();
    for (const o of inRange) {
      const row = map.get(key(o)) ?? { placed: 0, delivered: 0, sales: 0 };
      row.placed += 1;
      if (o.status === "delivered") { row.delivered += 1; row.sales += o.subtotal; }
      map.set(key(o), row);
    }
    return [...map.entries()]
      .map(([name, v]) => ({ name, ...v }))
      .sort((a, b) => b.sales - a.sales || b.placed - a.placed);
  };
  return {
    fromTs, toTs,
    placed: inRange.length,
    delivered: delivered.length,
    cancelled: inRange.filter((o) => o.status === "cancelled" || o.status === "rejected").length,
    foodSubtotal: delivered.reduce((a, o) => a + o.subtotal, 0),
    deliveryFees: delivered.reduce((a, o) => a + o.deliveryFee, 0),
    codCollected: delivered.filter((o) => o.paymentMethod === "cod")
      .reduce((a, o) => a + (o.codCollected ?? o.total), 0),
    prepaid: delivered.filter((o) => o.paymentMethod !== "cod").reduce((a, o) => a + o.total, 0),
    byStatus: statuses
      .map((status) => ({ status, label: STATUS_LABELS[status], count: inRange.filter((o) => o.status === status).length }))
      .filter((r) => r.count > 0),
    byWard: group((o) => o.wardName).map((r) => ({ wardName: r.name, placed: r.placed, delivered: r.delivered, sales: r.sales })),
    byShop: group((o) => o.shopName).map((r) => ({ shopName: r.name, placed: r.placed, delivered: r.delivered, sales: r.sales })),
  };
}

function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function reportCsv(r: RangeReport, dateLabel: (ts: number) => string): string {
  const lines: string[] = [
    `အစီရင်ခံစာ,${dateLabel(r.fromTs)} မှ ${dateLabel(r.toTs)}`,
    `Order တင်ထား,${r.placed}`,
    `ပို့ဆောင်ပြီး,${r.delivered}`,
    `ပယ်/ငြင်း,${r.cancelled}`,
    `အစားအစာ တန်ဖိုး (ပို့ပြီး),${r.foodSubtotal}`,
    `ပို့ဆောင်ခ (ပို့ပြီး),${r.deliveryFees}`,
    `COD ကောက်ထား,${r.codCollected}`,
    `KBZPay/Wave,${r.prepaid}`,
    "",
    "အခြေအနေ,အရေအတွက်",
    ...r.byStatus.map((s) => `${csvCell(s.label)},${s.count}`),
    "",
    "ရပ်ကွက်,Order,ပို့ပြီး,အရောင်း",
    ...r.byWard.map((w) => `${csvCell(w.wardName)},${w.placed},${w.delivered},${w.sales}`),
    "",
    "ဆိုင်,Order,ပို့ပြီး,အရောင်း",
    ...r.byShop.map((s) => `${csvCell(s.shopName)},${s.placed},${s.delivered},${s.sales}`),
  ];
  return "﻿" + lines.join("\n");
}

/* --------------------------- Backup export/import ----------------------- */

export function exportStateJson(state: AppState, now = Date.now()): string {
  return JSON.stringify(
    { app: "shwe-moung-hsat", exportedAt: new Date(now).toISOString(), state },
    null, 2,
  );
}

export type ImportResult = { ok: true; state: AppState } | { ok: false; error: string };

/** Validate a backup file (wrapped export or bare state) before applying.
 *  Caller runs migrateState on the result. */
export function parseImportedState(text: string): ImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: "ဖိုင်ကို ဖတ်လို့မရပါ — JSON backup ဖိုင် ဟုတ်မဟုတ် စစ်ပေးပါ" };
  }
  const candidate = (parsed as { state?: unknown })?.state ?? parsed;
  const s = candidate as Partial<AppState> | null;
  if (!s || typeof s !== "object") return { ok: false, error: "Backup အချက်အလက် မတွေ့ပါ" };
  for (const key of ["wards", "shops", "items", "orders", "riders"] as const) {
    if (!Array.isArray(s[key])) return { ok: false, error: `Backup မှာ ${key} စာရင်း မပါပါ` };
  }
  if (!s.wards!.length) return { ok: false, error: "Backup မှာ ရပ်ကွက် မပါပါ" };
  const state: AppState = {
    schemaVersion: Number.isFinite(s.schemaVersion) ? (s.schemaVersion as number) : 2,
    cityName: typeof s.cityName === "string" && s.cityName ? s.cityName : "မိုင်းဆတ်",
    wards: s.wards as AppState["wards"],
    shops: s.shops as AppState["shops"],
    items: s.items as AppState["items"],
    cart: s.cart && Array.isArray(s.cart.lines) ? s.cart : { shopId: null, lines: [] },
    selectedWardId: typeof s.selectedWardId === "string" ? s.selectedWardId : (s.wards![0]?.id ?? ""),
    orders: s.orders as AppState["orders"],
    riders: s.riders as AppState["riders"],
    currentRiderId: s.currentRiderId ?? null,
    settings: {
      acceptTimeoutMinutes: Number.isFinite(s.settings?.acceptTimeoutMinutes)
        ? (s.settings!.acceptTimeoutMinutes as number) : 10,
      commissionPercent: s.settings?.commissionPercent ?? null,
    },
    settlementMarks: s.settlementMarks && typeof s.settlementMarks === "object" ? s.settlementMarks : {},
    currentOwnerId: typeof s.currentOwnerId === "string" ? s.currentOwnerId : undefined,
    currentOwnerName: typeof s.currentOwnerName === "string" ? s.currentOwnerName : undefined,
    customer: s.customer && typeof s.customer === "object" ? s.customer : undefined,
  };
  return { ok: true, state };
}
