import type { Order, OrderItem, Rider } from "./types";
import { formatMMK } from "./logic";
import { mutateOrder, type OrderMutationResult } from "./order-logic";

/**
 * Milestone 3 — rider delivery + settlement (pure logic, unit-tested).
 *
 * Commission / delivery-fee ownership is NOT decided yet, so nothing here
 * assumes who keeps what: the delivery fee is always its own figure, and
 * commission is computed only when admin has set a rate (null = not set).
 *
 * Order flow with riders:
 *   accepted/preparing --assign (early)--> same status + riderId
 *   accepted/preparing --ready--> ready (no rider) | assigned (early rider)
 *   ready --assign--> assigned --pickup--> picked_up --deliver--> delivered
 *   assigned|picked_up --fail(reason)--> delivery_failed
 *   delivery_failed (proven pre-pickup only) --reassign/retry--> assigned
 *   delivery_failed (post-pickup or ambiguous) remains blocked until custody is reconciled.
 *   Admin cancellation is limited to proven pre-pickup failures in this interim local model.
 */

export const FAIL_REASONS = [
  "Customer ဖုန်းမကိုင်ပါ",
  "လိပ်စာ ရှာမတွေ့ပါ",
  "Customer မရှိပါ / တံခါးမဖွင့်ပါ",
  "Customer က ငြင်းလိုက်ပါတယ်",
  "လမ်းပိတ် / သွားလို့မရပါ",
];

export type RiderResult =
  | { ok: true; order: Order }
  | { ok: false; reason: RiderFailReason; order: Order };

export type RiderFailReason =
  | "invalid-transition"
  | "rider-inactive"
  | "rider-offline"
  | "reason-required"
  | "cod-note-required"
  | "cod-invalid"
  | "invalid-timestamp";

/** Accept only non-negative safe Unix-millisecond timestamps within the JS Date range. */
function isValidRiderTimestamp(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 &&
    Number.isFinite(new Date(value).getTime());
}

const ASSIGNABLE: Order["status"][] = [
  "accepted", "preparing", "ready", "assigned",
];

/** Pickup evidence is sticky: a timestamp OR an immutable history event is enough. */
export function hasPickupEvidence(order: Order): boolean {
  return order.pickedUpAt !== undefined ||
    order.history.some((event) => event.status === "picked_up");
}

/**
 * A failed delivery may be retried only when the event history positively
 * establishes an assignment but contains no pickup evidence. Ambiguous or
 * incomplete legacy records fail closed until custody is reconciled.
 */
function isSafePrePickupFailure(order: Order): boolean {
  return order.status === "delivery_failed" &&
    Boolean(order.riderId) &&
    !hasPickupEvidence(order) &&
    order.history.some((event) => event.status === "assigned");
}

/** Admin may assign/reassign only before pickup or after a proven pre-pickup failure. */
export function canAssignRider(order: Order): boolean {
  if (hasPickupEvidence(order)) return false;
  return ASSIGNABLE.includes(order.status) || isSafePrePickupFailure(order);
}

export function assignRider(order: Order, rider: Rider, now = Date.now()): RiderResult {
  if (!isValidRiderTimestamp(now)) return { ok: false, reason: "invalid-timestamp", order };
  if (!canAssignRider(order)) return { ok: false, reason: "invalid-transition", order };
  if (!rider.isActive) return { ok: false, reason: "rider-inactive", order };
  if (!isRiderOnline(rider)) return { ok: false, reason: "rider-offline", order };
  const toAssigned = order.status === "ready" || order.status === "assigned" || order.status === "delivery_failed";
  const next: Order = {
    ...order,
    status: toAssigned ? "assigned" : order.status,
    riderId: rider.id,
    riderName: rider.name,
    riderPhone: rider.phone,
    assignedAt: now,
    // A retry clears the failure state; the reason stays in history.
    deliveryFailReason: undefined,
    failedAt: undefined,
    history: [...order.history, { status: "assigned", at: now, reason: rider.name }],
  };
  return { ok: true, order: next };
}

/** Remove the rider before pickup; order returns to ready / preparing. */
export function unassignRider(order: Order, now = Date.now()): RiderResult {
  if (!isValidRiderTimestamp(now)) return { ok: false, reason: "invalid-timestamp", order };
  if (!canAssignRider(order) || !order.riderId) {
    return { ok: false, reason: "invalid-transition", order };
  }
  const next: Order = {
    ...order,
    status:
      order.status === "assigned" || order.status === "delivery_failed"
        ? "ready"
        : order.status,
    riderId: undefined,
    riderName: undefined,
    riderPhone: undefined,
    assignedAt: undefined,
    deliveryFailReason: undefined,
    failedAt: undefined,
    history: [...order.history, { status: "unassigned", at: now }],
  };
  return { ok: true, order: next };
}

/** Rider picked the food up from the shop — only from "assigned". */
export function pickupOrder(order: Order, now = Date.now()): RiderResult {
  if (!isValidRiderTimestamp(now)) return { ok: false, reason: "invalid-timestamp", order };
  if (order.status !== "assigned" || !order.riderId || hasPickupEvidence(order)) {
    return { ok: false, reason: "invalid-transition", order };
  }
  return {
    ok: true,
    order: {
      ...order,
      status: "picked_up",
      pickedUpAt: now,
      history: [...order.history, { status: "picked_up", at: now }],
    },
  };
}

/**
 * Rider delivered. For COD, codCollected is the cash actually taken
 * (prefilled with the total in UI); if it differs from the total a note
 * is required so settlement stays honest. KBZPay/Wave are manual
 * prepayments, so cash collected is always 0.
 */
export function deliverOrder(
  order: Order,
  args: { codCollected?: number; codNote?: string } = {},
  now = Date.now(),
): RiderResult {
  if (order.status !== "picked_up") return { ok: false, reason: "invalid-transition", order };
  if (!isValidRiderTimestamp(now)) return { ok: false, reason: "invalid-timestamp", order };
  let collected = 0;
  if (order.paymentMethod === "cod") {
    collected = args.codCollected ?? order.total;
    // MMK is stored as whole kyat. Reject fractional/unsafe values rather than
    // silently rounding cash records and corrupting the settlement ledger.
    if (!Number.isSafeInteger(order.total) || order.total < 0
      || !Number.isSafeInteger(collected) || collected < 0) {
      return { ok: false, reason: "cod-invalid", order };
    }
    if (collected !== order.total && !args.codNote?.trim()) {
      return { ok: false, reason: "cod-note-required", order };
    }
  }
  return {
    ok: true,
    order: {
      ...order,
      status: "delivered",
      deliveredAt: now,
      codCollected: collected,
      codNote: args.codNote?.trim() || undefined,
      history: [...order.history, { status: "delivered", at: now }],
    },
  };
}

/** Rider could not deliver — order returns to admin attention. */
export function failDelivery(order: Order, reason: string, now = Date.now()): RiderResult {
  if (!isValidRiderTimestamp(now)) return { ok: false, reason: "invalid-timestamp", order };
  if (order.status !== "assigned" && order.status !== "picked_up") {
    return { ok: false, reason: "invalid-transition", order };
  }
  if (!reason.trim()) return { ok: false, reason: "reason-required", order };
  return {
    ok: true,
    order: {
      ...order,
      status: "delivery_failed",
      deliveryFailReason: reason.trim(),
      failedAt: now,
      history: [...order.history, { status: "delivery_failed", at: now, reason: reason.trim() }],
    },
  };
}

/** Admin cancels a failed delivery (with reason shown to the customer). */
export function adminCancelFailed(order: Order, reason: string, now = Date.now()): RiderResult {
  if (!isValidRiderTimestamp(now)) return { ok: false, reason: "invalid-timestamp", order };
  if (order.status !== "delivery_failed" || hasPickupEvidence(order) ||
      !order.riderId || !order.history.some((event) => event.status === "assigned")) {
    return { ok: false, reason: "invalid-transition", order };
  }
  if (!reason.trim()) return { ok: false, reason: "reason-required", order };
  return {
    ok: true,
    order: {
      ...order,
      status: "cancelled",
      endReason: reason.trim(),
      history: [...order.history, { status: "cancelled", at: now, reason: reason.trim() }],
    },
  };
}

/* --------------------------- Rider summaries --------------------------- */

/** Deliveries a rider still has to complete (incl. early assignments). */
export function riderActiveDeliveries(orders: Order[], riderId: string): Order[] {
  return orders
    .filter(
      (o) =>
        o.riderId === riderId &&
        (o.status === "accepted" || o.status === "preparing" ||
          o.status === "ready" || o.status === "assigned" || o.status === "picked_up"),
    )
    .slice()
    .sort((a, b) => a.etaDeadline - b.etaDeadline);
}

export function sameLocalDay(a: number, b: number): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate();
}

export interface RiderDaySummary {
  deliveries: number;
  codCollected: number;
  deliveryFees: number;
  isComplete: boolean;
  issues: string[];
}

function summarizeRiderDay(orders: Order[], riderId: string, dayTs: number): RiderDaySummary {
  const issues: string[] = [];
  if (!Array.isArray(orders)) issues.push("Order စာရင်းပုံစံ မမှန်ပါ");
  if (typeof riderId !== "string" || !riderId.trim()) issues.push("Rider ID မရှိပါ");
  if (!Number.isFinite(dayTs) || !Number.isFinite(new Date(dayTs).getTime())) issues.push("ရက်စွဲ မမှန်ပါ");
  const done = Array.isArray(orders) ? orders.filter((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      issues.push("Order မှတ်တမ်းပုံစံ မမှန်ပါ");
      return false;
    }
    const o = raw as Order;
    return o.riderId === riderId && o.status === "delivered";
  }) : [];
  let deliveries = 0;
  let codCollected = 0;
  let deliveryFees = 0;
  const addSafe = (a: number, b: unknown) => {
    if (!Number.isSafeInteger(b) || (b as number) < 0) return null;
    const sum = a + (b as number);
    return Number.isSafeInteger(sum) ? sum : null;
  };
  const seen = new Set<string>();
  for (const o of done) {
    if (!Number.isFinite(o.deliveredAt) || !Number.isFinite(new Date(o.deliveredAt as number).getTime())) {
      issues.push(`${o.id || "Order"}: ပို့ပြီးရက်စွဲ မမှန်ပါ`);
      continue;
    }
    if (!sameLocalDay(o.deliveredAt as number, dayTs)) continue;
    if (typeof o.id !== "string" || !o.id.trim() || seen.has(o.id)) {
      issues.push("Order ID မရှိပါ သို့မဟုတ် ထပ်နေပါသည်");
      continue;
    }
    seen.add(o.id);
    if (o.paymentMethod !== "cod" && o.paymentMethod !== "kbzpay" && o.paymentMethod !== "wave") {
      issues.push(`${o.id}: Payment method မမှန်ပါ`);
      continue;
    }
    const fee = addSafe(deliveryFees, o.deliveryFee);
    const cod = o.paymentMethod === "cod" ? addSafe(codCollected, o.codCollected) : codCollected;
    if (fee === null) issues.push(`${o.id}: ပို့ဆောင်ခ မမှန်ပါ သို့မဟုတ် overflow ဖြစ်နေပါသည်`);
    if (cod === null) issues.push(`${o.id}: COD ကောက်ခံငွေ မရှိပါ သို့မဟုတ် မမှန်ပါ`);
    if (fee === null || cod === null) continue;
    deliveryFees = fee;
    codCollected = cod;
    deliveries += 1;
  }
  return { deliveries: issues.length ? 0 : deliveries, codCollected: issues.length ? 0 : codCollected,
    deliveryFees: issues.length ? 0 : deliveryFees, isComplete: issues.length === 0, issues };
}

/** A rider's delivered work on one local day (default today). */
export function riderDaySummary(orders: Order[], riderId: string, dayTs = Date.now()): RiderDaySummary {
  return summarizeRiderDay(orders, riderId, dayTs);
}

/** Amount the rider must collect at the door (0 if already paid manually). */
export function amountToCollect(order: Order): number {
  return order.paymentMethod === "cod" ? order.total : 0;
}

/** Delivered on time vs the promised ETA, honestly. */
export function deliveredTiming(order: Order): { onTime: boolean; minutes: number } | null {
  if (order.status !== "delivered"
    || !Number.isFinite(order.deliveredAt)
    || !Number.isFinite(order.etaDeadline)
    || !Number.isFinite(new Date(order.deliveredAt as number).getTime())
    || !Number.isFinite(new Date(order.etaDeadline).getTime())) return null;
  const diffMin = Math.round(((order.deliveredAt as number) - order.etaDeadline) / 60_000);
  if (!Number.isFinite(diffMin)) return null;
  return { onTime: diffMin <= 0, minutes: Math.abs(diffMin) };
}

/* ------------------------------ Settlement ------------------------------ */

export interface ShopSettlement {
  shopId: string;
  shopName: string;
  ordersDelivered: number;
  itemsSubtotal: number;
  deliveryFees: number;
  codCollected: number;
  kbzpayAmount: number;
  waveAmount: number;
  /** null when no commission rate is set — never invented. */
  commission: number | null;
  /** itemsSubtotal - commission; null when rate not set. Fee excluded. */
  subtotalAfterCommission: number | null;
}

export interface RiderSettlement {
  riderId: string;
  riderName: string;
  deliveries: number;
  deliveryFees: number;
  codToHandIn: number;
}

export interface SettlementIssue {
  orderId: string;
  reason: string;
}

export interface Settlement {
  dayTs: number;
  commissionPercent: number | null;
  /** False means figures are withheld because at least one source record is unsafe. */
  isComplete: boolean;
  issues: SettlementIssue[];
  shops: ShopSettlement[];
  riders: RiderSettlement[];
  totals: {
    ordersDelivered: number;
    itemsSubtotal: number;
    deliveryFees: number;
    codCollected: number;
    kbzpayAmount: number;
    waveAmount: number;
    commission: number | null;
  };
}

/**
 * Settlement for orders DELIVERED on the given local day.
 * KBZPay/Wave amounts are the order totals recorded as manually paid;
 * COD is the cash actually collected (may differ, with a note on the order).
 * Delivery fees stay a separate column — who keeps them is undecided.
 */
export function settlementForDay(
  orders: Order[],
  dayTs: number,
  commissionPercent: number | null,
): Settlement {
  const issues: SettlementIssue[] = [];
  const invalid = (orderId: string, reason: string) => issues.push({ orderId, reason });
  const validDay = Number.isFinite(dayTs) && Number.isFinite(new Date(dayTs).getTime());
  if (!validDay) invalid("", "Settlement ရက်စွဲ မမှန်ပါ");
  const rateValid = commissionPercent === null ||
    (Number.isFinite(commissionPercent) && commissionPercent >= 0 && commissionPercent <= 100);
  if (!rateValid) invalid("", "Commission rate သည် 0–100% အတွင်း မရှိပါ");

  const sourceOrders: Order[] = [];
  if (!Array.isArray(orders)) invalid("", "Order စာရင်းပုံစံ မမှန်ပါ");
  else {
    for (const raw of orders as unknown[]) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        invalid("(unknown order)", "Order မှတ်တမ်းပုံစံ မမှန်ပါ");
        continue;
      }
      sourceOrders.push(raw as Order);
    }
  }
  const delivered = sourceOrders.filter((o) => o.status === "delivered");
  const done: Order[] = [];
  const seenOrderIds = new Set<string>();
  for (const o of delivered) {
    if (!Number.isFinite(o.deliveredAt) || !Number.isFinite(new Date(o.deliveredAt as number).getTime())) {
      invalid(typeof o.id === "string" ? o.id : "", "ပို့ပြီးရက်စွဲ မရှိပါ သို့မဟုတ် မမှန်ပါ");
      continue;
    }
    if (validDay && sameLocalDay(o.deliveredAt as number, dayTs)) done.push(o);
  }

  const safeMoney = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
  for (const o of done) {
    const id = typeof o.id === "string" && o.id.trim() ? o.id : "(unknown order)";
    if (id !== "(unknown order)" && seenOrderIds.has(id)) invalid(id, "Delivered Order ID ထပ်နေပါသည်");
    if (id !== "(unknown order)") seenOrderIds.add(id);
    if (typeof o.shopId !== "string" || !o.shopId.trim()) invalid(id, "Shop ID မရှိပါ");
    if (typeof o.shopName !== "string" || !o.shopName.trim()) invalid(id, "Shop အမည် မရှိပါ");
    if (!safeMoney(o.subtotal)) invalid(id, "အစားအစာတန်ဖိုးသည် safe whole-kyat amount မဟုတ်ပါ");
    if (!safeMoney(o.deliveryFee)) invalid(id, "ပို့ဆောင်ခသည် safe whole-kyat amount မဟုတ်ပါ");
    if (!safeMoney(o.total)) invalid(id, "Order total သည် safe whole-kyat amount မဟုတ်ပါ");
    if (o.paymentMethod !== "cod" && o.paymentMethod !== "kbzpay" && o.paymentMethod !== "wave") {
      invalid(id, "Payment method မသိရှိသော တန်ဖိုးဖြစ်နေပါသည်");
    }
    if (o.paymentMethod === "cod" && !safeMoney(o.codCollected)) {
      invalid(id, "COD ကောက်ခံငွေ မရှိပါ သို့မဟုတ် safe whole-kyat amount မဟုတ်ပါ");
    }
    if (o.riderId !== undefined && (typeof o.riderId !== "string" || !o.riderId.trim())) {
      invalid(id, "Rider ID သတ်မှတ်ချက် မမှန်ပါ");
    }
    if (o.riderName !== undefined && (typeof o.riderName !== "string" || !o.riderName.trim())) {
      invalid(id, "Rider အမည် သတ်မှတ်ချက် မမှန်ပါ");
    }
  }

  const empty = (): Settlement => ({
    dayTs, commissionPercent: rateValid ? commissionPercent : null, isComplete: false, issues,
    shops: [], riders: [],
    totals: { ordersDelivered: 0, itemsSubtotal: 0, deliveryFees: 0, codCollected: 0,
      kbzpayAmount: 0, waveAmount: 0, commission: null },
  });
  if (issues.length) return empty();

  const addSafe = (a: number, b: number): number | null => {
    const sum = a + b;
    return Number.isSafeInteger(sum) && sum >= 0 ? sum : null;
  };
  const calculateCommission = (subtotal: number, rate: number): number | null => {
    // Use integer arithmetic so a large subtotal never loses precision in subtotal * rate.
    const [coefficient, exponentText] = String(rate).toLowerCase().split("e");
    const [whole, fraction = ""] = coefficient.split(".");
    const exponent = exponentText === undefined ? 0 : Number(exponentText);
    const scale = fraction.length - exponent;
    let numerator = BigInt(`${whole}${fraction}`);
    let denominator = 100n;
    if (scale > 0) denominator *= 10n ** BigInt(scale);
    else if (scale < 0) numerator *= 10n ** BigInt(-scale);
    const rounded = (BigInt(subtotal) * numerator + denominator / 2n) / denominator;
    return rounded <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(rounded) : null;
  };
  const shopMap = new Map<string, ShopSettlement>();
  const riderMap = new Map<string, RiderSettlement>();
  for (const o of done) {
    const existingShop = shopMap.get(o.shopId);
    if (existingShop && existingShop.shopName !== o.shopName) {
      invalid(o.id, "Shop ID တစ်ခုတွင် Shop အမည် မတူညီသော မှတ်တမ်းများ ရှိနေပါသည်");
      continue;
    }
    const shop = existingShop ?? {
      shopId: o.shopId, shopName: o.shopName, ordersDelivered: 0,
      itemsSubtotal: 0, deliveryFees: 0, codCollected: 0,
      kbzpayAmount: 0, waveAmount: 0, commission: null, subtotalAfterCommission: null,
    };
    shop.ordersDelivered += 1;
    const nextSubtotal = addSafe(shop.itemsSubtotal, o.subtotal);
    const nextFees = addSafe(shop.deliveryFees, o.deliveryFee);
    const nextCod = addSafe(shop.codCollected, o.paymentMethod === "cod" ? o.codCollected as number : 0);
    const nextKbz = addSafe(shop.kbzpayAmount, o.paymentMethod === "kbzpay" ? o.total : 0);
    const nextWave = addSafe(shop.waveAmount, o.paymentMethod === "wave" ? o.total : 0);
    if ([nextSubtotal, nextFees, nextCod, nextKbz, nextWave].some((v) => v === null)) {
      invalid(o.id, "Shop စုစုပေါင်း ငွေပမာဏ safe integer limit ကျော်နေပါသည်");
      continue;
    }
    shop.itemsSubtotal = nextSubtotal as number;
    shop.deliveryFees = nextFees as number;
    shop.codCollected = nextCod as number;
    shop.kbzpayAmount = nextKbz as number;
    shop.waveAmount = nextWave as number;
    shopMap.set(o.shopId, shop);

    if (o.riderId) {
      const rider = riderMap.get(o.riderId) ?? {
        riderId: o.riderId, riderName: o.riderName ?? o.riderId,
        deliveries: 0, deliveryFees: 0, codToHandIn: 0,
      };
      const riderFees = addSafe(rider.deliveryFees, o.deliveryFee);
      const riderCod = addSafe(rider.codToHandIn, o.paymentMethod === "cod" ? o.codCollected as number : 0);
      if (riderFees === null || riderCod === null) {
        invalid(o.id, "Rider စုစုပေါင်း ငွေပမာဏ safe integer limit ကျော်နေပါသည်");
        continue;
      }
      rider.deliveries += 1;
      rider.deliveryFees = riderFees;
      rider.codToHandIn = riderCod;
      riderMap.set(o.riderId, rider);
    }
  }
  if (issues.length) return empty();

  const shops = [...shopMap.values()].sort((a, b) => b.itemsSubtotal - a.itemsSubtotal);
  for (const shop of shops) {
    if (commissionPercent !== null) {
      const commission = calculateCommission(shop.itemsSubtotal, commissionPercent);
      if (commission === null || commission < 0 || commission > shop.itemsSubtotal) {
        invalid(shop.shopId, "Commission တွက်ချက်မှုသည် safe integer range ပြင်ပရောက်နေပါသည်");
        continue;
      }
      shop.commission = commission;
      shop.subtotalAfterCommission = shop.itemsSubtotal - commission;
    }
  }
  const riders = [...riderMap.values()].sort((a, b) => b.deliveries - a.deliveries);
  const totalKeys = ["itemsSubtotal", "deliveryFees", "codCollected", "kbzpayAmount", "waveAmount"] as const;
  const totals = { ordersDelivered: done.length, itemsSubtotal: 0, deliveryFees: 0, codCollected: 0,
    kbzpayAmount: 0, waveAmount: 0, commission: commissionPercent === null ? null : 0 };
  for (const shop of shops) {
    for (const key of totalKeys) {
      const sum = addSafe(totals[key], shop[key]);
      if (sum === null) invalid(shop.shopId, "နေ့စဉ်စုစုပေါင်းသည် safe integer limit ကျော်နေပါသည်");
      else totals[key] = sum;
    }
    if (commissionPercent !== null) {
      const sum = addSafe(totals.commission as number, shop.commission ?? 0);
      if (sum === null) invalid(shop.shopId, "Commission စုစုပေါင်းသည် safe integer limit ကျော်နေပါသည်");
      else totals.commission = sum;
    }
  }
  if (issues.length) return empty();
  return { dayTs, commissionPercent, isComplete: true, issues: [], shops, riders, totals };
}

export function dayLabel(dayTs: number): string {
  const d = new Date(dayTs);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Plain-text settlement for copy/share. Figures match settlementForDay. */
export function settlementText(s: Settlement): string {
  if (!s.isComplete) {
    return `Big Big — ငွေရှင်းတမ်း ${dayLabel(s.dayTs)}\nစာရင်းမပြည့်စုံပါ — ငွေကြေးပမာဏများကို မတွက်/မထုတ်ပေးပါ။\n${s.issues.map((x) => `${x.orderId || "Report"}: ${x.reason}`).join("\n")}`;
  }
  const lines: string[] = [
    `Big Big — ငွေရှင်းတမ်း ${dayLabel(s.dayTs)}`,
    s.commissionPercent === null
      ? "Commission: မသတ်မှတ်ရသေးပါ (တွက်မထားပါ)"
      : `Commission: ${s.commissionPercent}% (အစားအစာ တန်ဖိုးပေါ်)`,
    "ပို့ဆောင်ခက သီးသန့်ပြထားပါတယ် — ဘယ်သူ့ဝေစုလဲ မသတ်မှတ်ရသေးပါ",
    "",
    "== ဆိုင်အလိုက် ==",
  ];
  if (s.shops.length === 0) lines.push("ဒီနေ့ ပို့ဆောင်ပြီး order မရှိပါ");
  for (const shop of s.shops) {
    lines.push(
      `${shop.shopName}: order ${shop.ordersDelivered} · အစားအစာ ${formatMMK(shop.itemsSubtotal)} · ပို့ဆောင်ခ ${formatMMK(shop.deliveryFees)} · COD ကောက်ထား ${formatMMK(shop.codCollected)} · KBZPay ${formatMMK(shop.kbzpayAmount)} · Wave ${formatMMK(shop.waveAmount)}` +
        (shop.commission === null
          ? " · commission မသတ်မှတ်ရသေး"
          : ` · commission ${formatMMK(shop.commission)} · အစားအစာ-commission ${formatMMK(shop.subtotalAfterCommission ?? 0)}`),
    );
  }
  lines.push("", "== Rider အလိုက် ==");
  if (s.riders.length === 0) lines.push("ဒီနေ့ ပို့ဆောင်ပြီး rider မရှိပါ");
  for (const r of s.riders) {
    lines.push(`${r.riderName}: ပို့ပြီး ${r.deliveries} · ပို့ဆောင်ခ ${formatMMK(r.deliveryFees)} · COD အပ်ရန် ${formatMMK(r.codToHandIn)}`);
  }
  lines.push(
    "",
    `စုစုပေါင်း: order ${s.totals.ordersDelivered} · အစားအစာ ${formatMMK(s.totals.itemsSubtotal)} · ပို့ဆောင်ခ ${formatMMK(s.totals.deliveryFees)} · COD ${formatMMK(s.totals.codCollected)} · KBZPay ${formatMMK(s.totals.kbzpayAmount)} · Wave ${formatMMK(s.totals.waveAmount)}` +
      (s.totals.commission === null ? "" : ` · commission ${formatMMK(s.totals.commission)}`),
  );
  return lines.join("\n");
}

function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV settlement (UTF-8 BOM so Excel shows Burmese correctly). */
export function settlementCsv(s: Settlement): string {
  if (!s.isComplete) {
    const rows = [["settlement_status", "incomplete"], ["order_id", "reason"], ...s.issues.map((x) => [x.orderId, x.reason])];
    return "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
  }
  const rows: (string | number)[][] = [
    [`Big Big settlement ${dayLabel(s.dayTs)}`],
    [`commission_percent`, s.commissionPercent === null ? "not_set" : s.commissionPercent],
    [],
    ["shop", "orders_delivered", "items_subtotal_mmk", "delivery_fees_mmk", "cod_collected_mmk", "kbzpay_mmk", "wave_mmk", "commission_mmk", "subtotal_after_commission_mmk"],
    ...s.shops.map((shop) => [
      shop.shopName, shop.ordersDelivered, shop.itemsSubtotal, shop.deliveryFees,
      shop.codCollected, shop.kbzpayAmount, shop.waveAmount,
      shop.commission === null ? "not_set" : shop.commission,
      shop.subtotalAfterCommission === null ? "not_set" : shop.subtotalAfterCommission,
    ]),
    ["TOTAL", s.totals.ordersDelivered, s.totals.itemsSubtotal, s.totals.deliveryFees, s.totals.codCollected, s.totals.kbzpayAmount, s.totals.waveAmount, s.totals.commission === null ? "not_set" : s.totals.commission, ""],
    [],
    ["rider", "deliveries", "delivery_fees_mmk", "cod_to_hand_in_mmk"],
    ...s.riders.map((r) => [r.riderName, r.deliveries, r.deliveryFees, r.codToHandIn]),
  ];
  return "﻿" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/* --------------------- Section 3: rider daily work --------------------- */

/** Assignable right now: admin-active AND rider switched themselves online. */
export function isRiderOnline(rider: Rider): boolean {
  return rider.isActive && rider.isOnline !== false;
}

export interface RiderQueue {
  /** Assigned, food not picked up yet (incl. early assignment while preparing). */
  pickup: Order[];
  /** Picked up, on the way to the customer. */
  delivering: Order[];
  /** Failed after pickup; food custody may still remain with this rider. */
  custodyAttention: Order[];
  /** Delivered today, latest first. */
  doneToday: Order[];
  /** Rows withheld because this rider has non-unique order IDs across shops. */
  ambiguousOrderCount: number;
}

/** Resolve a rider detail only within that rider's assignments. Duplicate IDs fail closed. */
export function findRiderOrder(orders: Order[], riderId: string, orderId: string): Order | undefined {
  if (!riderId || !orderId) return undefined;
  const matches = orders.filter((order) => order.id === orderId && order.riderId === riderId);
  return matches.length === 1 ? matches[0] : undefined;
}

/** Revalidate rider ownership against the latest order snapshot before any rider-side mutation. */
export function mutateRiderOrder(
  orders: Order[], riderId: string, orderId: string, shopId: string,
  update: (current: Order) => Order | null,
): OrderMutationResult {
  if (!riderId?.trim()) return { ok: false, reason: "rejected", orders };
  return mutateOrder(orders, orderId, shopId, (current) => {
    if (current.riderId !== riderId) return null;
    const updated = update(current);
    return updated?.riderId === riderId ? updated : null;
  });
}

/** The rider's work queue, each group sorted by promised ETA deadline. */
export function riderQueue(orders: Order[], riderId: string, now = Date.now()): RiderQueue {
  const mine = riderId ? orders.filter((o) => o.riderId === riderId) : [];
  const idCounts = new Map<string, number>();
  for (const order of mine) {
    if (typeof order.id === "string" && order.id) {
      idCounts.set(order.id, (idCounts.get(order.id) ?? 0) + 1);
    }
  }
  // An ID collision makes detail resolution ambiguous, even when the rows belong
  // to different shops or appear in different queue sections. Hide every match.
  const ambiguousIds = new Set([...idCounts].filter(([, count]) => count > 1).map(([id]) => id));
  const safeMine = mine.filter((order) => typeof order.id === "string" && order.id && !ambiguousIds.has(order.id));
  const byEta = (a: Order, b: Order) => a.etaDeadline - b.etaDeadline;
  return {
    pickup: safeMine
      .filter((o) => ["accepted", "preparing", "ready", "assigned"].includes(o.status))
      .sort(byEta),
    delivering: safeMine.filter((o) => o.status === "picked_up").sort(byEta),
    custodyAttention: safeMine
      .filter((o) => o.status === "delivery_failed" && hasPickupEvidence(o))
      .sort(byEta),
    doneToday: safeMine
      .filter((o) => o.status === "delivered" && o.deliveredAt !== undefined && sameLocalDay(o.deliveredAt, now))
      .sort((a, b) => (b.deliveredAt ?? 0) - (a.deliveredAt ?? 0)),
    ambiguousOrderCount: mine.filter((order) => typeof order.id !== "string" || !order.id || ambiguousIds.has(order.id)).length,
  };
}

export interface RiderStats {
  deliveries: number;
  codCollected: number;
  deliveryFees: number;
  onTime: number;
  late: number;
  onTimePercent: number | null;
  isComplete: boolean;
  issues: string[];
}

/** Delivered-work stats over the last `days` local days including today. */
export function riderStats(orders: Order[], riderId: string, now = Date.now(), days = 1): RiderStats {
  const invalid = !Number.isFinite(now) || !Number.isFinite(new Date(now).getTime()) ||
    !Number.isSafeInteger(days) || days < 1 || days > 366;
  if (invalid) return { deliveries: 0, codCollected: 0, deliveryFees: 0, onTime: 0, late: 0,
    onTimePercent: null, isComplete: false, issues: ["ရက်စွဲ သို့မဟုတ် ရက်အရေအတွက် မမှန်ပါ"] };
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (days - 1));
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  const windowOrders = Array.isArray(orders) ? orders.filter((o) => o && typeof o === "object" &&
    o.riderId === riderId && o.status === "delivered" &&
    (!Number.isFinite(o.deliveredAt) || ((o.deliveredAt as number) >= start.getTime() && (o.deliveredAt as number) <= end.getTime()))) : orders;
  const summaries = new Map<number, RiderDaySummary>();
  for (let i = 0; i < days; i++) {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    summaries.set(d.getTime(), summarizeRiderDay(windowOrders, riderId, d.getTime()));
  }
  const issues = [...summaries.values()].flatMap((x) => x.issues);
  const deliveries = [...summaries.values()].reduce((sum, x) => sum + x.deliveries, 0);
  const codCollected = [...summaries.values()].reduce((sum, x) => sum + x.codCollected, 0);
  const deliveryFees = [...summaries.values()].reduce((sum, x) => sum + x.deliveryFees, 0);
  if (![deliveries, codCollected, deliveryFees].every(Number.isSafeInteger)) issues.push("Rider စုစုပေါင်းသည် safe integer limit ကျော်နေပါသည်");
  const done = Array.isArray(windowOrders) ? windowOrders.filter((o) => o && typeof o === "object" && o.status === "delivered") : [];
  for (const o of done) {
    if (!Number.isFinite(o.etaDeadline)) issues.push(`${o.id || "Order"}: ETA deadline မမှန်ပါ`);
  }
  const onTime = done.filter((o) => Number.isFinite(o.deliveredAt) && Number.isFinite(o.etaDeadline) && (o.deliveredAt as number) <= o.etaDeadline).length;
  const complete = issues.length === 0;
  return { deliveries: complete ? deliveries : 0, codCollected: complete ? codCollected : 0,
    deliveryFees: complete ? deliveryFees : 0, onTime: complete ? onTime : 0,
    late: complete ? deliveries - onTime : 0,
    onTimePercent: !complete || deliveries === 0 ? null : Math.round((onTime / deliveries) * 100),
    isComplete: complete, issues };
}

/** Per-day delivered summary for the last `days` days, oldest first. */
export function riderEarningsByDay(
  orders: Order[], riderId: string, now = Date.now(), days = 7,
): (RiderDaySummary & { dayTs: number })[] {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - i);
    const s = riderDaySummary(orders, riderId, d.getTime());
    out.push({ dayTs: d.getTime(), ...s });
  }
  return out;
}

/** Stable checklist key for one order line (same item may repeat). */
export function pickedItemKey(item: OrderItem, index: number): string {
  return `${index}:${item.itemId}:${item.option ?? ""}`;
}

export function togglePickedItem(order: Order, key: string): Order {
  const cur = order.pickedItemKeys ?? [];
  const next = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key];
  return { ...order, pickedItemKeys: next };
}

export function pickedCount(order: Order): number {
  const valid = new Set(order.items.map((item, i) => pickedItemKey(item, i)));
  return (order.pickedItemKeys ?? []).filter((k) => valid.has(k)).length;
}

export function allItemsPicked(order: Order): boolean {
  return order.items.length > 0 && pickedCount(order) === order.items.length;
}

/** Change calculator: customer hands over `given`, collect `total`. */
export function changeDue(total: number, given: number): { change: number; shortBy: number } {
  const diff = Math.round(given) - Math.round(total);
  return { change: Math.max(0, diff), shortBy: Math.max(0, -diff) };
}

/** Append a timestamped rider contact note (unreachable, arrived, …). */
export function addRiderNote(order: Order, text: string, now = Date.now()): Order {
  const clean = text.trim();
  if (!clean) return order;
  return { ...order, riderNotes: [...(order.riderNotes ?? []), { at: now, text: clean }] };
}

/** External maps *search* link for a typed address — not GPS/tracking. */
export function mapsSearchUrl(parts: (string | undefined)[]): string {
  const q = parts.map((p) => (p ?? "").trim()).filter(Boolean).join(", ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}

/** Plain-text daily summary the rider can copy/share. */
export function riderDailySummaryText(
  riderName: string, stats: RiderStats, dayTs: number, codHandedIn: boolean,
): string {
  if (!stats.isComplete) return [
    `Big Big — Rider နေ့စဉ်အကျဉ်း ${dayLabel(dayTs)}`,
    "စာရင်းမပြည့်စုံပါ — ငွေကြေးပမာဏများကို မထုတ်ပေးပါ။",
    ...stats.issues,
  ].join("\n");
  return [
    `Big Big — Rider နေ့စဉ်အကျဉ်း ${dayLabel(dayTs)}`,
    `Rider: ${riderName}`,
    `ပို့ပြီး: ${stats.deliveries} ခု` +
      (stats.onTimePercent === null ? "" : ` · အချိန်မှန် ${stats.onTimePercent}% (${stats.onTime}/${stats.deliveries})`),
    `COD အပ်ရန်: ${formatMMK(stats.codCollected)}${codHandedIn ? " (အပ်ပြီး ✓)" : ""}`,
    `ပို့ဆောင်ခ စုစု: ${formatMMK(stats.deliveryFees)} (ဝေစု မသတ်မှတ်ရသေး)`,
  ].join("\n");
}
