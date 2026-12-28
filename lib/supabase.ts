import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isSupabaseConfigured, supabaseConfig } from "./supabase-config";
import type {
  AppSettings, AppState, MenuItem, Order, OrderStatus, Rider, Shop, Ward,
} from "./types";

/**
 * Supabase data layer.
 *
 * Config ဗလာဖြစ်နေရင် client မရှိဘဲ app က နမူနာ (demo) mode နဲ့
 * စက်ထဲမှာပဲ အလုပ်လုပ်တယ်။ Config ဖြည့်ပြီးရင် ဒီ layer က
 * wards/shops/menu/orders/riders/settings ကို Supabase ကနေ ဖတ်/ရေးပြီး
 * realtime နဲ့ စက်အချင်းချင်း update ဖြစ်စေတယ်။
 *
 * UI က AppState ပုံစံနဲ့ပဲ ဆက်အလုပ်လုပ်တယ် — ဒီ file က DB row နဲ့
 * app type ကြား ပြောင်းပေးပြီး၊ state အပြောင်းအလဲ (diff) ကို
 * Supabase ဆီ ပို့ပေးတယ်။ ဒါကြောင့် ရှိပြီးသား screen တွေ အကုန်
 * connected mode မှာလည်း တကယ် အလုပ်လုပ်တယ်။
 */

export type UserRole = "customer" | "shop_owner" | "rider" | "admin";

export interface Profile {
  id: string;
  role: UserRole;
  name: string;
  phone: string;
  /** First owned shop for legacy single-shop callers; null when none exist. */
  shopId: string | null;
  /** All server-verified shop IDs owned by this account (multi-branch support). */
  shopIds?: string[];
  riderId: string | null;
  /** Verified Neon rider resource; present only for the exact rider role. */
  rider?: Rider;
  /** Server-verified separate authority; never inferred from the admin role. */
  appOwner?: boolean;
}

let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (!client) {
    const { url, anonKey } = supabaseConfig();
    client = createClient(url, anonKey, {
      auth: { persistSession: true, autoRefreshToken: true },
    });
  }
  return client;
}

/* ------------------------- role gating ------------------------- */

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
  if (customerId !== undefined) row.customer_id = customerId;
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

/* ------------------------- remote fetch ------------------------- */

export interface RemoteSlice {
  cityName: string;
  wards: Ward[];
  shops: Shop[];
  items: MenuItem[];
  orders: Order[];
  riders: Rider[];
  settings: AppSettings;
}

export async function fetchRemoteSlice(sb: SupabaseClient): Promise<RemoteSlice> {
  const [wards, shops, items, orders, orderItems, riders, settings] = await Promise.all([
    sb.from("wards").select("*").order("created_at"),
    sb.from("shops").select("*").order("created_at"),
    sb.from("menu_items").select("*").order("created_at"),
    sb.from("orders").select("*").order("placed_at", { ascending: false }).limit(500),
    sb.from("order_items").select("*"),
    sb.from("riders").select("*").order("created_at"),
    sb.from("settings").select("*").eq("id", 1).maybeSingle(),
  ]);
  for (const res of [wards, shops, items, orders, orderItems, riders, settings]) {
    if (res.error) throw new Error(res.error.message);
  }
  const itemsByOrder = new Map<string, Row[]>();
  for (const row of (orderItems.data ?? []) as Row[]) {
    const key = String(row.order_id);
    itemsByOrder.set(key, [...(itemsByOrder.get(key) ?? []), row]);
  }
  const s = settings.data as Row | null;
  return {
    cityName: typeof s?.city_name === "string" && s.city_name ? s.city_name : "မိုင်းဆတ်",
    wards: ((wards.data ?? []) as Row[]).map(wardFromRow),
    shops: ((shops.data ?? []) as Row[]).map(shopFromRow),
    items: ((items.data ?? []) as Row[]).map(itemFromRow),
    orders: ((orders.data ?? []) as Row[]).map((r) =>
      orderFromRow(r, itemsByOrder.get(String(r.id)) ?? [])),
    riders: ((riders.data ?? []) as Row[]).map(riderFromRow),
    settings: {
      acceptTimeoutMinutes: Number(s?.accept_timeout_minutes ?? 10),
      commissionPercent:
        s?.commission_percent === null || s?.commission_percent === undefined
          ? null : Number(s.commission_percent),
    },
  };
}

/** Remote data ကို local state ထဲ ထည့်တယ် — cart/ရွေးထားတဲ့ ရပ်ကွက် မပျက်ဘူး။ */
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

/* ------------------------- diff sync (write) ------------------------- */

function diffById<T extends { id: string }>(prev: T[], next: T[]) {
  const prevMap = new Map(prev.map((x) => [x.id, x]));
  const nextMap = new Map(next.map((x) => [x.id, x]));
  const changed = next.filter((x) => {
    const old = prevMap.get(x.id);
    return !old || JSON.stringify(old) !== JSON.stringify(x);
  });
  const removed = prev.filter((x) => !nextMap.has(x.id)).map((x) => x.id);
  const added = changed.filter((x) => !prevMap.has(x.id));
  return { changed, removed, added };
}

export interface SyncContext {
  profile: Profile;
}

/**
 * State အပြောင်းအလဲကို Supabase ဆီ ပို့တယ်။ Error ဖြစ်ရင် throw လုပ်ပြီး
 * caller က toast ပြပြီး remote ကနေ ပြန် fetch လုပ်တယ် (အမှန်တရားက DB)။
 */
export async function syncStateDiff(
  sb: SupabaseClient,
  prev: AppState,
  next: AppState,
  ctx: SyncContext,
): Promise<void> {
  const jobs: PromiseLike<{ error: { message: string } | null }>[] = [];
  const push = (p: PromiseLike<{ error: { message: string } | null }>) => jobs.push(p);

  const wards = diffById(prev.wards, next.wards);
  if (wards.changed.length) push(sb.from("wards").upsert(wards.changed.map(wardToRow)));
  if (wards.removed.length) push(sb.from("wards").delete().in("id", wards.removed));

  const shops = diffById(prev.shops, next.shops);
  if (shops.changed.length) {
    push(sb.from("shops").upsert(shops.changed.map((s) =>
      shopToRow(s, shops.added.some((a) => a.id === s.id) && ctx.profile.role !== "admin"
        ? ctx.profile.id : undefined))));
  }
  if (shops.removed.length) push(sb.from("shops").delete().in("id", shops.removed));

  const items = diffById(prev.items, next.items);
  for (const item of items.changed) {
    let toSave = item;
    if (item.photoDataUrl?.startsWith("data:")) {
      const url = await uploadMenuPhoto(sb, item);
      if (url) toSave = { ...item, photoDataUrl: url };
    }
    push(sb.from("menu_items").upsert(itemToRow(toSave)));
  }
  if (items.removed.length) push(sb.from("menu_items").delete().in("id", items.removed));

  const riders = diffById(prev.riders, next.riders);
  if (riders.changed.length) push(sb.from("riders").upsert(riders.changed.map(riderToRow)));
  if (riders.removed.length) push(sb.from("riders").delete().in("id", riders.removed));

  const orders = diffById(prev.orders, next.orders);
  for (const order of orders.changed) {
    const isNew = orders.added.some((a) => a.id === order.id);
    if (isNew) {
      const { error } = await sb.from("orders")
        .insert(orderToRow(order, ctx.profile.id));
      if (error) throw new Error(error.message);
      if (order.items.length) {
        const { error: itemError } = await sb.from("order_items").insert(
          order.items.map((i) => ({
            order_id: order.id, item_id: i.itemId || null, name: i.name,
            option: i.option ?? null, unit_price: i.unitPrice, qty: i.qty,
          })),
        );
        if (itemError) throw new Error(itemError.message);
      }
    } else {
      push(sb.from("orders").update(orderToRow(order)).eq("id", order.id));
    }
  }
  if (orders.removed.length) push(sb.from("orders").delete().in("id", orders.removed));

  if (prev.cityName !== next.cityName
    || JSON.stringify(prev.settings) !== JSON.stringify(next.settings)) {
    push(sb.from("settings").upsert({
      id: 1, city_name: next.cityName,
      accept_timeout_minutes: next.settings.acceptTimeoutMinutes,
      commission_percent: next.settings.commissionPercent,
    }));
  }

  const results = await Promise.all(jobs);
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(failed.error.message);
}

/** Menu ပုံကို Storage 'menu-photos' bucket ဆီ တင်ပြီး public URL ပြန်ပေးတယ်။ */
export async function uploadMenuPhoto(
  sb: SupabaseClient,
  item: MenuItem,
): Promise<string | null> {
  if (!item.photoDataUrl?.startsWith("data:")) return item.photoDataUrl ?? null;
  try {
    const res = await fetch(item.photoDataUrl);
    const blob = await res.blob();
    const ext = blob.type.includes("png") ? "png" : "jpg";
    const path = `${item.shopId}/${item.id}-${Date.now()}.${ext}`;
    const { error } = await sb.storage.from("menu-photos")
      .upload(path, blob, { contentType: blob.type || "image/jpeg", upsert: true });
    if (error) return null;
    return sb.storage.from("menu-photos").getPublicUrl(path).data.publicUrl;
  } catch {
    return null;
  }
}

/* ------------------------- auth helpers ------------------------- */

export function authErrorMessage(error: { message: string }): string {
  const m = error.message.toLowerCase();
  if (m.includes("invalid login credentials")) return "Email သို့မဟုတ် password မှားနေပါတယ်";
  if (m.includes("already registered") || m.includes("already been registered"))
    return "ဒီ email နဲ့ အကောင့်ရှိပြီးသားပါ — ဝင်လိုက်ပါ";
  if (m.includes("password should be")) return "Password က အနည်းဆုံး ၆ လုံး ရှိရပါမယ်";
  if (m.includes("email not confirmed"))
    return "Email ကို အတည်ပြုဖို့ လိုပါတယ် — inbox ထဲက link ကို နှိပ်ပေးပါ";
  if (m.includes("rate limit") || m.includes("too many"))
    return "ခဏစောင့်ပြီး ပြန်ကြိုးစားပေးပါ";
  if (m.includes("fetch") || m.includes("network"))
    return "အင်တာနက် ချိတ်ဆက်မှု စစ်ပေးပါ";
  return "မအောင်မြင်ပါ — ထပ်ကြိုးစားပေးပါ";
}

export async function fetchProfile(
  sb: SupabaseClient,
  userId: string,
): Promise<Profile | null> {
  const { data, error } = await sb.from("profiles")
    .select("*").eq("id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? profileFromRow(data as Row) : null;
}
