import type { Order, Rider } from "./types";
import { formatMMK } from "./logic";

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
 *   delivery_failed --reassign/retry--> assigned | --admin cancel--> cancelled
 *   reassign/unassign are allowed any time before pickup.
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
  | "reason-required"
  | "cod-note-required"
  | "cod-invalid";

const ASSIGNABLE: Order["status"][] = [
  "accepted", "preparing", "ready", "assigned", "delivery_failed",
];

/** Admin may assign/reassign an active rider before pickup. */
export function canAssignRider(order: Order): boolean {
  return ASSIGNABLE.includes(order.status);
}

export function assignRider(order: Order, rider: Rider, now = Date.now()): RiderResult {
  if (!canAssignRider(order)) return { ok: false, reason: "invalid-transition", order };
  if (!rider.isActive) return { ok: false, reason: "rider-inactive", order };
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
  if (order.status !== "assigned" || !order.riderId) {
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
  let collected = 0;
  if (order.paymentMethod === "cod") {
    collected = args.codCollected ?? order.total;
    if (!Number.isFinite(collected) || collected < 0) {
      return { ok: false, reason: "cod-invalid", order };
    }
    collected = Math.round(collected);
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
  if (order.status !== "delivery_failed") {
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
  codCollected: number;   // cash to hand in
  deliveryFees: number;   // fee total (ownership not decided)
}

/** A rider's delivered work on one local day (default today). */
export function riderDaySummary(orders: Order[], riderId: string, dayTs = Date.now()): RiderDaySummary {
  const done = orders.filter(
    (o) => o.riderId === riderId && o.status === "delivered" && o.deliveredAt !== undefined && sameLocalDay(o.deliveredAt, dayTs),
  );
  return {
    deliveries: done.length,
    codCollected: done.reduce((a, o) => a + (o.codCollected ?? 0), 0),
    deliveryFees: done.reduce((a, o) => a + o.deliveryFee, 0),
  };
}

/** Amount the rider must collect at the door (0 if already paid manually). */
export function amountToCollect(order: Order): number {
  return order.paymentMethod === "cod" ? order.total : 0;
}

/** Delivered on time vs the promised ETA, honestly. */
export function deliveredTiming(order: Order): { onTime: boolean; minutes: number } | null {
  if (order.status !== "delivered" || order.deliveredAt === undefined) return null;
  const diffMin = Math.round((order.deliveredAt - order.etaDeadline) / 60_000);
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

export interface Settlement {
  dayTs: number;
  commissionPercent: number | null;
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
  const done = orders.filter(
    (o) => o.status === "delivered" && o.deliveredAt !== undefined && sameLocalDay(o.deliveredAt, dayTs),
  );
  const rate =
    commissionPercent !== null && Number.isFinite(commissionPercent) && commissionPercent >= 0
      ? commissionPercent
      : null;

  const shopMap = new Map<string, ShopSettlement>();
  const riderMap = new Map<string, RiderSettlement>();
  for (const o of done) {
    const shop = shopMap.get(o.shopId) ?? {
      shopId: o.shopId, shopName: o.shopName, ordersDelivered: 0,
      itemsSubtotal: 0, deliveryFees: 0, codCollected: 0,
      kbzpayAmount: 0, waveAmount: 0, commission: null, subtotalAfterCommission: null,
    };
    shop.ordersDelivered += 1;
    shop.itemsSubtotal += o.subtotal;
    shop.deliveryFees += o.deliveryFee;
    if (o.paymentMethod === "cod") shop.codCollected += o.codCollected ?? 0;
    else if (o.paymentMethod === "kbzpay") shop.kbzpayAmount += o.total;
    else shop.waveAmount += o.total;
    shopMap.set(o.shopId, shop);

    if (o.riderId) {
      const rider = riderMap.get(o.riderId) ?? {
        riderId: o.riderId, riderName: o.riderName ?? o.riderId,
        deliveries: 0, deliveryFees: 0, codToHandIn: 0,
      };
      rider.deliveries += 1;
      rider.deliveryFees += o.deliveryFee;
      rider.codToHandIn += o.codCollected ?? 0;
      riderMap.set(o.riderId, rider);
    }
  }

  const shops = [...shopMap.values()].sort((a, b) => b.itemsSubtotal - a.itemsSubtotal);
  for (const shop of shops) {
    if (rate !== null) {
      shop.commission = Math.round((shop.itemsSubtotal * rate) / 100);
      shop.subtotalAfterCommission = shop.itemsSubtotal - shop.commission;
    }
  }
  const riders = [...riderMap.values()].sort((a, b) => b.deliveries - a.deliveries);

  return {
    dayTs,
    commissionPercent: rate,
    shops,
    riders,
    totals: {
      ordersDelivered: done.length,
      itemsSubtotal: shops.reduce((a, s) => a + s.itemsSubtotal, 0),
      deliveryFees: shops.reduce((a, s) => a + s.deliveryFees, 0),
      codCollected: shops.reduce((a, s) => a + s.codCollected, 0),
      kbzpayAmount: shops.reduce((a, s) => a + s.kbzpayAmount, 0),
      waveAmount: shops.reduce((a, s) => a + s.waveAmount, 0),
      commission: rate === null ? null : shops.reduce((a, s) => a + (s.commission ?? 0), 0),
    },
  };
}

export function dayLabel(dayTs: number): string {
  const d = new Date(dayTs);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Plain-text settlement for copy/share. Figures match settlementForDay. */
export function settlementText(s: Settlement): string {
  const lines: string[] = [
    `ရွှေမိုင်းဆတ် — ငွေရှင်းတမ်း ${dayLabel(s.dayTs)}`,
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
  const rows: (string | number)[][] = [
    [`Shwe Mong Hsat settlement ${dayLabel(s.dayTs)}`],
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
