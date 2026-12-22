import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isSupabaseConfigured, supabaseConfig } from "./supabase-config";
import type {
  AppSettings, AppState, MenuItem, Order, Rider, Shop, Ward,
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

import type { Profile } from "./supabase-domain";
import {
  itemFromRow, itemToRow, orderFromRow, orderToRow, profileFromRow,
  riderFromRow, riderToRow, shopFromRow, shopToRow, wardFromRow, wardToRow,
} from "./supabase-domain";
export type { Profile, UserRole, VisibleTabs } from "./supabase-domain";
export {
  isAllowedTransition, itemFromRow, itemToRow, orderFromRow, orderToRow,
  profileFromRow, shopFromRow, shopToRow, riderFromRow, riderToRow,
  visibleTabs, wardFromRow, wardToRow,
} from "./supabase-domain";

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

type Row = Record<string, unknown>;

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
