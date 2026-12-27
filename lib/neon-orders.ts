import type { Cart, Order, PaymentMethod } from "./types";
import { neonApiRequest } from "./api-client";

interface NeonOrderItem {
  id: string;
  menuItemId: string;
  name: string;
  option: string | null;
  unitPriceMmk: number;
  quantity: number;
  note: string;
  lineTotalMmk: number;
}

export interface NeonOrderRecord {
  id: string;
  code: string;
  shopId: string;
  shopName: string;
  shopPhone?: string | null;
  shopAddress?: string | null;
  shopLandmark?: string | null;
  customerName: string;
  customerPhone: string;
  wardId: string;
  wardName: string;
  deliveryAddress: string;
  landmark: string;
  customerNote: string;
  paymentMethod: PaymentMethod;
  subtotalMmk: number;
  deliveryFeeMmk: number;
  totalMmk: number;
  etaMinutes: number;
  placedAt: string | number;
  etaDeadline: string | number;
  acceptDeadline: string | number;
  status: Order["status"];
  endReason: string | null;
  prepExtraMinutes: number;
  readyAt: string | number | null;
  riderId?: string | null;
  riderName?: string | null;
  riderPhone?: string | null;
  assignedAt?: string | number | null;
  pickedUpAt?: string | number | null;
  deliveredAt?: string | number | null;
  codCollectedMmk?: number | string | null;
  codNote?: string | null;
  deliveryFailReason?: string | null;
  failedAt?: string | number | null;
  items?: NeonOrderItem[];
}

function epoch(value: string | number | null): number {
  if (value === null) return 0;
  if (typeof value === "number") return value < 1e12 ? value * 1000 : value;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) throw new Error("Neon API returned an invalid timestamp");
  return parsed;
}

export function mapNeonOrder(row: NeonOrderRecord): Order {
  return {
    id: row.id,
    code: row.code,
    shopId: row.shopId,
    shopName: row.shopName,
    shopPhone: row.shopPhone ?? undefined,
    shopAddress: row.shopAddress ?? undefined,
    shopLandmark: row.shopLandmark ?? undefined,
    customerName: row.customerName,
    phone: row.customerPhone,
    wardId: row.wardId,
    wardName: row.wardName,
    address: row.deliveryAddress,
    landmark: row.landmark ?? "",
    note: row.customerNote ?? "",
    paymentMethod: row.paymentMethod,
    items: (row.items ?? []).map((item) => ({
      itemId: item.menuItemId,
      name: item.name,
      option: item.option ?? undefined,
      unitPrice: Number(item.unitPriceMmk),
      qty: item.quantity,
      note: item.note ?? "",
    })),
    subtotal: Number(row.subtotalMmk),
    deliveryFee: Number(row.deliveryFeeMmk),
    total: Number(row.totalMmk),
    etaMinutes: row.etaMinutes,
    placedAt: epoch(row.placedAt),
    etaDeadline: epoch(row.etaDeadline),
    acceptDeadline: epoch(row.acceptDeadline),
    status: row.status,
    history: [],
    endReason: row.endReason ?? undefined,
    prepExtraMinutes: row.prepExtraMinutes ?? 0,
    readyAt: row.readyAt === null ? undefined : epoch(row.readyAt),
    riderId: row.riderId ?? undefined,
    riderName: row.riderName ?? undefined,
    riderPhone: row.riderPhone ?? undefined,
    assignedAt: row.assignedAt == null ? undefined : epoch(row.assignedAt),
    pickedUpAt: row.pickedUpAt == null ? undefined : epoch(row.pickedUpAt),
    deliveredAt: row.deliveredAt == null ? undefined : epoch(row.deliveredAt),
    codCollected: row.codCollectedMmk == null ? undefined : Number(row.codCollectedMmk),
    codNote: row.codNote ?? undefined,
    deliveryFailReason: row.deliveryFailReason ?? undefined,
    failedAt: row.failedAt == null ? undefined : epoch(row.failedAt),
    isDemo: false,
  };
}

interface OrderResponse { order: NeonOrderRecord; idempotentReplay?: boolean }
interface OrdersResponse { orders: NeonOrderRecord[]; limit: number; offset: number }

export async function createNeonOrder(input: {
  cart: Cart;
  customerName: string;
  customerPhone: string;
  wardId: string;
  deliveryAddress: string;
  landmark: string;
  customerNote: string;
  paymentMethod: PaymentMethod;
  idempotencyKey: string;
}): Promise<{ order: Order; idempotentReplay: boolean }> {
  const result = await neonApiRequest<OrderResponse>("/v1/orders", {
    method: "POST",
    body: {
      shopId: input.cart.shopId,
      wardId: input.wardId,
      idempotencyKey: input.idempotencyKey,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      deliveryAddress: input.deliveryAddress,
      landmark: input.landmark,
      customerNote: input.customerNote,
      paymentMethod: input.paymentMethod,
      items: input.cart.lines.map((line) => ({
        menuItemId: line.itemId,
        quantity: line.qty,
        option: line.option ?? null,
        note: line.note ?? "",
      })),
    },
  });
  return { order: mapNeonOrder(result.order), idempotentReplay: result.idempotentReplay === true };
}

export async function listNeonOrders(): Promise<Order[]> {
  const page = await neonApiRequest<OrdersResponse>("/v1/orders?limit=50&offset=0");
  return page.orders.map(mapNeonOrder);
}

export async function listNeonShopOrders(): Promise<Order[]> {
  const page = await neonApiRequest<OrdersResponse>("/v1/shop/orders?limit=100&offset=0");
  return page.orders.map(mapNeonOrder);
}

export async function updateNeonShopOrder(
  orderId: string,
  action: "accept" | "reject" | "preparing" | "ready",
  options: { reason?: string; prepExtraMinutes?: number } = {},
): Promise<Order> {
  const result = await neonApiRequest<OrderResponse>(
    `/v1/shop/orders/${encodeURIComponent(orderId)}/${action}`,
    { method: "POST", body: options },
  );
  return mapNeonOrder(result.order);
}

export async function listNeonRiderOrders(): Promise<Order[]> {
  const page = await neonApiRequest<OrdersResponse>("/v1/rider/orders?limit=100&offset=0");
  return page.orders.map(mapNeonOrder);
}

export async function listNeonAdminOrders(status = "all", offset = 0): Promise<Order[]> {
  if (!Number.isInteger(offset) || offset < 0 || offset > 10000) throw new Error("Invalid Admin order offset");
  const page = await neonApiRequest<OrdersResponse>(
    `/v1/admin/orders?status=${encodeURIComponent(status)}&limit=100&offset=${offset}`,
  );
  return page.orders.map(mapNeonOrder);
}

export async function setNeonRiderOnline(isOnline: boolean): Promise<{ isOnline: boolean }> {
  const result = await neonApiRequest<{ rider: { isOnline: boolean } }>("/v1/rider/online", {
    method: "PATCH", body: { isOnline },
  });
  return { isOnline: result.rider.isOnline };
}

export async function updateNeonRiderDelivery(
  orderId: string,
  action: "pickup" | "delivered" | "failed",
  options: { codCollectedMmk?: number; codNote?: string; reason?: string } = {},
): Promise<Order> {
  const result = await neonApiRequest<OrderResponse>(
    `/v1/rider/orders/${encodeURIComponent(orderId)}/${action}`,
    { method: "POST", body: options },
  );
  return mapNeonOrder(result.order);
}

export async function cancelNeonOrder(orderId: string, reason = "Customer cancelled"): Promise<Order> {
  await neonApiRequest<OrderResponse>(`/v1/orders/${encodeURIComponent(orderId)}/cancel`, {
    method: "POST",
    body: { reason },
  });
  const detail = await neonApiRequest<OrderResponse>(`/v1/orders/${encodeURIComponent(orderId)}`);
  return mapNeonOrder(detail.order);
}
