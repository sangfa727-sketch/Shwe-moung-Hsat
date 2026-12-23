import type { AppSettings, AppState, MenuItem, Order, OrderStatus, Rider, Shop, Ward } from "./types";

/** Backend-neutral role presentation, status-transition, and database row mapping helpers. */

export type UserRole = "customer" | "shop_owner" | "rider" | "admin";

export interface Profile {
  id: string;
  role: UserRole;
  name: string;
  phone: string;
  shopId: string | null;
  riderId: string | null;
}

export interface VisibleTabs {
  home: boolean;
  cart: boolean;
  orders: boolean;
  owner: boolean;
  admin: boolean;
  rider: boolean;
}

/**
 * ဘယ် tab တွေ ပြမလဲ။
 * - demo mode (config မရှိသေး): preview အနေနဲ့ အကုန်ပြ (label တပ်ထားတယ်)
 * - connected + မဝင်ရသေး (guest): ဆိုင်ကြည့်/ခြင်းပဲ
 * - connected + role: ကိုယ့် role နဲ့ ဆိုင်တာပဲ (admin က အကုန်)
 */
export function visibleTabs(
  connected: boolean,
  profile: Profile | null,
): VisibleTabs {
  if (!connected) {
    return { home: true, cart: true, orders: true, owner: true, admin: true, rider: true };
  }
  if (!profile) {
    return { home: true, cart: true, orders: false, owner: false, admin: false, rider: false };
  }
  switch (profile.role) {
    case "admin":
      return { home: true, cart: true, orders: true, owner: true, admin: true, rider: true };
    case "shop_owner":
      return { home: true, cart: true, orders: true, owner: true, admin: false, rider: false };
    case "rider":
      return { home: true, cart: true, orders: true, owner: false, admin: false, rider: true };
    default:
      return { home: true, cart: true, orders: true, owner: false, admin: false, rider: false };
  }
}

/* ------------------- status transition mirror ------------------- */
/* supabase/schema.sql ထဲက guard_order_transition() နဲ့ အတူတူပါ။ */

const ALLOWED: Record<OrderStatus, OrderStatus[]> = {
  pending: ["accepted", "rejected", "cancelled"],
  accepted: ["preparing", "ready", "cancelled"],
  preparing: ["ready", "cancelled"],
  ready: ["assigned", "cancelled"],
  assigned: ["picked_up", "ready", "delivery_failed", "cancelled"],
  picked_up: ["delivered", "delivery_failed"],
  delivery_failed: ["assigned", "ready", "cancelled"],
  delivered: [],
  rejected: [],
  cancelled: [],
};

export function isAllowedTransition(from: OrderStatus, to: OrderStatus): boolean {
  return from === to || ALLOWED[from].includes(to);
}

/* ------------------------- row <-> app mapping ------------------------- */

type Row = Record<string, unknown>;

const ts = (v: unknown): number =>
  typeof v === "string" ? new Date(v).getTime() : typeof v === "number" ? v : 0;
const iso = (v?: number): string | null =>
  v === undefined || v === null ? null : new Date(v).toISOString();

export function wardFromRow(r: Row): Ward {
  return {
    id: String(r.id), name: String(r.name ?? ""),
    deliveryFee: Number(r.delivery_fee ?? 0),
    deliveryMinutes: Number(r.delivery_minutes ?? 20),
    isDemo: Boolean(r.is_demo) || undefined,
  };
}
export function wardToRow(w: Ward): Row {
  return {
    id: w.id, name: w.name, delivery_fee: w.deliveryFee,
    delivery_minutes: w.deliveryMinutes, is_demo: Boolean(w.isDemo),
  };
}

export function shopFromRow(r: Row): Shop {
  return {
    id: String(r.id), name: String(r.name ?? ""),
    wardId: String(r.ward_id ?? ""), category: String(r.category ?? "အခြား"),
    description: String(r.description ?? ""),
    prepMinutes: Number(r.prep_minutes ?? 15),
    isOpen: r.is_open !== false,
    isDemo: Boolean(r.is_demo) || undefined,
  };
}
export function shopToRow(s: Shop, ownerId?: string | null): Row {
  const row: Row = {
    id: s.id, name: s.name, ward_id: s.wardId || null, category: s.category,
    description: s.description, prep_minutes: s.prepMinutes,
    is_open: s.isOpen, is_demo: Boolean(s.isDemo),
  };
  if (ownerId !== undefined) row.owner_id = ownerId;
  return row;
}

export function itemFromRow(r: Row): MenuItem {
  return {
    id: String(r.id), shopId: String(r.shop_id ?? ""),
    name: String(r.name ?? ""), price: Number(r.price ?? 0),
    category: String(r.category ?? "အခြား"),
    description: String(r.description ?? ""),
    photoDataUrl: typeof r.photo_url === "string" && r.photo_url ? r.photo_url : undefined,
    isAvailable: r.is_available !== false,
    options: Array.isArray(r.options) && r.options.length ? (r.options as string[]) : undefined,
    isDemo: Boolean(r.is_demo) || undefined,
  };
}
export function itemToRow(i: MenuItem): Row {
  return {
    id: i.id, shop_id: i.shopId, name: i.name, price: i.price,
    category: i.category, description: i.description,
    photo_url: i.photoDataUrl && !i.photoDataUrl.startsWith("data:") ? i.photoDataUrl : null,
    options: i.options ?? [], is_available: i.isAvailable,
    is_demo: Boolean(i.isDemo),
  };
}

export function riderFromRow(r: Row): Rider {
  return {
    id: String(r.id), name: String(r.name ?? ""), phone: String(r.phone ?? ""),
    vehicleNote: String(r.vehicle_note ?? ""), isActive: r.is_active !== false,
    isDemo: Boolean(r.is_demo) || undefined,
  };
}
export function riderToRow(r: Rider): Row {
  return {
    id: r.id, name: r.name, phone: r.phone, vehicle_note: r.vehicleNote,
    is_active: r.isActive, is_demo: Boolean(r.isDemo),
  };
}

export function orderFromRow(r: Row, items: Row[]): Order {
  return {
    id: String(r.id), code: String(r.code ?? ""),
    customerUserId: typeof r.customer_user_id === "string" && r.customer_user_id
      ? r.customer_user_id : undefined,
    shopId: String(r.shop_id ?? ""), shopName: String(r.shop_name ?? ""),
    customerName: String(r.customer_name ?? ""), phone: String(r.phone ?? ""),
    wardId: String(r.ward_id ?? ""), wardName: String(r.ward_name ?? ""),
    address: String(r.address ?? ""), landmark: String(r.landmark ?? ""),
    note: String(r.note ?? ""),
    paymentMethod: (r.payment_method as Order["paymentMethod"]) ?? "cod",
    items: items.map((i) => ({
      itemId: String(i.item_id ?? ""), name: String(i.name ?? ""),
      option: typeof i.option === "string" && i.option ? i.option : undefined,
      unitPrice: Number(i.unit_price ?? 0), qty: Number(i.qty ?? 0),
    })),
    subtotal: Number(r.subtotal ?? 0), deliveryFee: Number(r.delivery_fee ?? 0),
    total: Number(r.total ?? 0), etaMinutes: Number(r.eta_minutes ?? 0),
    placedAt: ts(r.placed_at), etaDeadline: ts(r.eta_deadline),
    acceptDeadline: ts(r.accept_deadline),
    status: (r.status as OrderStatus) ?? "pending",
    history: Array.isArray(r.history) ? (r.history as Order["history"]) : [],
    endReason: typeof r.end_reason === "string" && r.end_reason ? r.end_reason : undefined,
    isDemo: Boolean(r.is_demo) || undefined,
    riderId: typeof r.rider_id === "string" && r.rider_id ? r.rider_id : undefined,
    riderName: typeof r.rider_name === "string" && r.rider_name ? r.rider_name : undefined,
    riderPhone: typeof r.rider_phone === "string" && r.rider_phone ? r.rider_phone : undefined,
    assignedAt: r.assigned_at ? ts(r.assigned_at) : undefined,
    readyAt: r.ready_at ? ts(r.ready_at) : undefined,
    pickedUpAt: r.picked_up_at ? ts(r.picked_up_at) : undefined,
    deliveredAt: r.delivered_at ? ts(r.delivered_at) : undefined,
    codCollected: r.cod_collected === null || r.cod_collected === undefined
      ? undefined : Number(r.cod_collected),
    codNote: typeof r.cod_note === "string" && r.cod_note ? r.cod_note : undefined,
    deliveryFailReason: typeof r.delivery_fail_reason === "string" && r.delivery_fail_reason
      ? r.delivery_fail_reason : undefined,
    failedAt: r.failed_at ? ts(r.failed_at) : undefined,
  };
}

export function orderToRow(o: Order, customerId?: string | null): Row {
  const row: Row = {
    id: o.id, code: o.code, shop_id: o.shopId, shop_name: o.shopName,
    rider_id: o.riderId ?? null, rider_name: o.riderName ?? null,
    rider_phone: o.riderPhone ?? null,
    customer_name: o.customerName, phone: o.phone,
    ward_id: o.wardId || null, ward_name: o.wardName,
    address: o.address, landmark: o.landmark, note: o.note,
    payment_method: o.paymentMethod, status: o.status,
    subtotal: o.subtotal, delivery_fee: o.deliveryFee, total: o.total,
    eta_minutes: o.etaMinutes,
    placed_at: iso(o.placedAt), eta_deadline: iso(o.etaDeadline),
    accept_deadline: iso(o.acceptDeadline),
    history: o.history, end_reason: o.endReason ?? null,
    assigned_at: iso(o.assignedAt), ready_at: iso(o.readyAt),
    picked_up_at: iso(o.pickedUpAt), delivered_at: iso(o.deliveredAt),
    cod_collected: o.codCollected ?? null, cod_note: o.codNote ?? null,
    delivery_fail_reason: o.deliveryFailReason ?? null,
    failed_at: iso(o.failedAt), is_demo: Boolean(o.isDemo),
  };
  const ownerId = customerId !== undefined ? customerId : o.customerUserId;
  if (typeof ownerId === "string" && ownerId.trim()) row.customer_user_id = ownerId;
  return row;
}

export function profileFromRow(r: Row): Profile {
  return {
    id: String(r.id),
    role: (r.role as UserRole) ?? "customer",
    name: String(r.name ?? ""), phone: String(r.phone ?? ""),
    shopId: typeof r.shop_id === "string" && r.shop_id ? r.shop_id : null,
    riderId: typeof r.rider_id === "string" && r.rider_id ? r.rider_id : null,
  };
}


/** Remote snapshot shape shared by adapters and application state. */
export interface RemoteSlice {
  cityName: string;
  wards: Ward[];
  shops: Shop[];
  items: MenuItem[];
  orders: Order[];
  riders: Rider[];
  settings: AppSettings;
}

/** Merge a remote snapshot without discarding the local cart or a valid ward selection. */
export function mergeRemoteSlice(state: AppState, slice: RemoteSlice): AppState {
  return {
    ...state,
    cityName: slice.cityName,
    wards: slice.wards.length ? slice.wards : state.wards,
    shops: slice.shops,
    items: slice.items,
    orders: slice.orders,
    riders: slice.riders,
    settings: slice.settings,
    selectedWardId: slice.wards.some((w) => w.id === state.selectedWardId)
      ? state.selectedWardId
      : slice.wards[0]?.id ?? state.selectedWardId,
  };
}
