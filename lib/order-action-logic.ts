import type { Order } from "./types";
import { acceptWithPrep } from "./owner-logic";
import { transitionOrder, type OrderAction } from "./order-logic";

export interface OrderActionRequest {
  orderId: string;
  shopId: string;
  action: OrderAction;
  reason?: string;
  prepExtraMinutes?: number;
}

export type OrderActionResult =
  | { ok: true; order: Order }
  | { ok: false; reason: "not-found" | "ambiguous-order" | "invalid-transition" | "accept-deadline-expired" };

/**
 * Pure, latest-snapshot order transition. Call from a functional state updater
 * so concurrent updates (including auto-cancel) are serialized against the
 * actual state React is committing.
 */
export function applyOrderActionToOrders(
  orders: Order[],
  request: OrderActionRequest,
  now: number,
): { orders: Order[]; result: OrderActionResult } {
  const matches = orders.filter((order) => order.id === request.orderId && order.shopId === request.shopId);
  if (matches.length === 0) return { orders, result: { ok: false, reason: "not-found" } };
  // Duplicate identities inside one shop are ambiguous; never mutate multiple records.
  if (matches.length !== 1) return { orders, result: { ok: false, reason: "ambiguous-order" } };
  const current = matches[0];

  if (request.action === "accept" && current.status === "pending" && now > current.acceptDeadline) {
    return { orders, result: { ok: false, reason: "accept-deadline-expired" } };
  }

  const transition = request.action === "accept"
    ? acceptWithPrep(current, request.prepExtraMinutes ?? 0, now)
    : transitionOrder(current, request.action, now, request.reason);

  if (!transition.ok) {
    return { orders, result: { ok: false, reason: "invalid-transition" } };
  }

  return {
    orders: orders.map((order) => order.id === request.orderId && order.shopId === request.shopId
      ? transition.order : order),
    result: { ok: true, order: transition.order },
  };
}
