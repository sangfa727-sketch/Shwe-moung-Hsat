import type {
  CustomerProfile, MenuItem, Order, SavedAddress, Shop, Ward,
} from "./types";
import { etaMinutes, isShopOpenNow, uid } from "./logic";
import { isActiveOrder } from "./order-logic";
import { isShopApproved } from "./shop-registration";

/**
 * Section 4 (customer) pure logic: favourites, saved addresses, shop
 * search/sort, recently-ordered, min-order progress, ETA countdown and
 * customer order grouping. All derived from real on-device data — no
 * ratings, discounts or distances are invented anywhere here.
 */

export function emptyCustomer(): CustomerProfile {
  return { name: "", phone: "", addresses: [], favouriteShopIds: [] };
}

export function ensureCustomer(c: CustomerProfile | undefined): CustomerProfile {
  if (!c) return emptyCustomer();
  return {
    name: c.name ?? "",
    phone: c.phone ?? "",
    addresses: Array.isArray(c.addresses) ? c.addresses : [],
    favouriteShopIds: Array.isArray(c.favouriteShopIds) ? c.favouriteShopIds : [],
  };
}

/* ---------------------------- Favourites ---------------------------- */

export function isFavourite(c: CustomerProfile, shopId: string): boolean {
  return c.favouriteShopIds.includes(shopId);
}

export function toggleFavourite(c: CustomerProfile, shopId: string): CustomerProfile {
  const has = isFavourite(c, shopId);
  return {
    ...c,
    favouriteShopIds: has
      ? c.favouriteShopIds.filter((id) => id !== shopId)
      : [shopId, ...c.favouriteShopIds],
  };
}

/* --------------------------- Saved addresses --------------------------- */

/** Invariant: at most one default; if any address exists one is default. */
export function normalizeAddresses(addresses: SavedAddress[]): SavedAddress[] {
  if (addresses.length === 0) return [];
  const firstDefault = addresses.findIndex((a) => a.isDefault);
  const keep = firstDefault >= 0 ? firstDefault : 0;
  return addresses.map((a, i) => ({ ...a, isDefault: i === keep }));
}

export function upsertAddress(
  c: CustomerProfile,
  input: { id?: string; label: string; wardId: string; address: string; landmark: string; isDefault?: boolean },
): CustomerProfile {
  const existing = input.id ? c.addresses.find((a) => a.id === input.id) : undefined;
  const entry: SavedAddress = {
    id: existing?.id ?? uid("addr"),
    label: input.label.trim() || "လိပ်စာ",
    wardId: input.wardId,
    address: input.address.trim(),
    landmark: input.landmark.trim(),
    isDefault: input.isDefault ?? existing?.isDefault ?? c.addresses.length === 0,
  };
  let next = existing
    ? c.addresses.map((a) => (a.id === entry.id ? entry : a))
    : [...c.addresses, entry];
  if (entry.isDefault) next = next.map((a) => ({ ...a, isDefault: a.id === entry.id }));
  return { ...c, addresses: normalizeAddresses(next) };
}

export function deleteAddress(c: CustomerProfile, addressId: string): CustomerProfile {
  return { ...c, addresses: normalizeAddresses(c.addresses.filter((a) => a.id !== addressId)) };
}

export function setDefaultAddress(c: CustomerProfile, addressId: string): CustomerProfile {
  return {
    ...c,
    addresses: normalizeAddresses(c.addresses.map((a) => ({ ...a, isDefault: a.id === addressId }))),
  };
}

export function defaultAddress(c: CustomerProfile): SavedAddress | undefined {
  return c.addresses.find((a) => a.isDefault) ?? c.addresses[0];
}

/** A saved address is selectable only while its Ward still exists. */
export function isAddressWardValid(wardId: string, wards: Ward[]): boolean {
  return typeof wardId === "string" && !!wardId.trim() && wards.some((ward) => ward.id === wardId);
}

/** Changing delivery Ward invalidates the address entered for the previous Ward. */
export function shouldResetAddressForWardChange(currentWardId: string, nextWardId: string): boolean {
  return currentWardId !== nextWardId;
}

/* --------------------------- Search & sort --------------------------- */

export type ShopSort = "open" | "fastest" | "min-order";

export const SHOP_SORT_LABELS: Record<ShopSort, string> = {
  open: "ဖွင့်ထားတာ အရင်",
  fastest: "အမြန်ဆုံး ရောက်မည်",
  "min-order": "အနည်းဆုံး မှာရတာ နည်းတာ",
};

/**
 * Sort shops on real fields only. Open shops always stay above closed
 * ones within every mode (a closed shop can never be ordered from);
 * ties keep the original list order.
 */
export function sortShops(shops: Shop[], sort: ShopSort, ward: Ward, now = Date.now()): Shop[] {
  return shops
    .map((shop, idx) => ({ shop, idx }))
    .sort((a, b) => {
      const openDiff = Number(isShopOpenNow(b.shop, now)) - Number(isShopOpenNow(a.shop, now));
      if (openDiff !== 0) return openDiff;
      if (sort === "fastest") {
        const d = etaMinutes(a.shop, ward) - etaMinutes(b.shop, ward);
        if (d !== 0) return d;
      } else if (sort === "min-order") {
        const d = (a.shop.minOrder ?? 0) - (b.shop.minOrder ?? 0);
        if (d !== 0) return d;
      }
      return a.idx - b.idx;
    })
    .map(({ shop }) => shop);
}

export interface ItemMatch { item: MenuItem; shop: Shop }

/** Menu-item search results across shops (name/description/category). */
export function searchMenuItems(
  shops: Shop[], items: MenuItem[], query: string, limit = 8,
): ItemMatch[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const out: ItemMatch[] = [];
  for (const item of items) {
    const hay = `${item.name} ${item.description} ${item.category}`.toLowerCase();
    if (!hay.includes(q)) continue;
    const shop = shops.find((s) => s.id === item.shopId);
    if (shop && isShopApproved(shop)) out.push({ item, shop });
    if (out.length >= limit) break;
  }
  return out;
}

export function shopMatchesQuery(shop: Shop, items: MenuItem[], query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (`${shop.name} ${shop.category} ${shop.description}`.toLowerCase().includes(q)) return true;
  return items.some(
    (i) => i.shopId === shop.id &&
      `${i.name} ${i.description} ${i.category}`.toLowerCase().includes(q),
  );
}

/** Shops the customer actually ordered from before, most recent first. */
export function recentlyOrderedShops(orders: Order[], shops: Shop[], limit = 4): Shop[] {
  const seen: string[] = [];
  const sorted = orders.slice().sort((a, b) => b.placedAt - a.placedAt);
  for (const o of sorted) {
    if (o.status === "cancelled" || o.status === "rejected") continue;
    if (!seen.includes(o.shopId)) seen.push(o.shopId);
  }
  return seen
    .map((id) => shops.find((s) => s.id === id))
    .filter((s): s is Shop => !!s && isShopApproved(s))
    .slice(0, limit);
}

/* ------------------------- Min-order / ETA ------------------------- */

export function minOrderProgress(subtotal: number, minOrder: number | undefined) {
  const min = minOrder && minOrder > 0 ? minOrder : 0;
  if (min === 0) return { min: 0, remaining: 0, ratio: 1, met: true };
  return {
    min,
    remaining: Math.max(0, min - subtotal),
    ratio: Math.min(1, subtotal / min),
    met: subtotal >= min,
  };
}

/** Minutes until the promised ETA (negative = already overdue). */
export function etaMinutesLeft(order: Order, now = Date.now()): number {
  return Math.ceil((order.etaDeadline - now) / 60000);
}

/* --------------------------- Order grouping --------------------------- */

export interface CustomerOrderGroups {
  active: Order[];
  done: Order[];
  ended: Order[]; // rejected / cancelled
}

export function groupCustomerOrders(orders: Order[]): CustomerOrderGroups {
  const sorted = orders.slice().sort((a, b) => b.placedAt - a.placedAt);
  return {
    active: sorted.filter(isActiveOrder),
    done: sorted.filter((o) => o.status === "delivered"),
    ended: sorted.filter((o) => o.status === "rejected" || o.status === "cancelled"),
  };
}

/** Human shop-closed reason for customer cards (real state only). */
export function shopClosedLabel(shop: Shop, now = Date.now()): string | null {
  if (shop.isSuspended) return "ယာယီရပ်ထားသည်";
  if (isShopOpenNow(shop, now)) return null;
  if (!shop.isOpen) return "ပိတ်ထားသည်";
  const closedDays = shop.closedDays ?? [];
  if (closedDays.includes(new Date(now).getDay()) && !(shop.openTime && shop.closeTime)) {
    return "ဒီနေ့ ပိတ်ရက်";
  }
  if (shop.openTime && shop.closeTime) return `ဖွင့်ချိန် ${shop.openTime}–${shop.closeTime}`;
  return "ပိတ်ထားသည်";
}
