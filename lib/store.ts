import type { AppState } from "./types";
import { demoOrders, demoOrdersM3, demoRiders, seedState } from "./seed";
import { DEMO_OWNER_ID, DEMO_OWNER_NAME } from "./shop-registration";
import { ensureShopCategories } from "./shop-categories";

/**
 * Data layer (Milestone 1-3).
 *
 * Planned backend is Supabase (see supabase/schema.sql), but no Supabase
 * project/keys exist yet, so the app persists on-device in localStorage.
 * Every visible action really works and survives reload on this device;
 * nothing here fakes sync or auth. When Supabase is connected, swap this
 * repository implementation — the UI only talks to these functions.
 *
 * Migrations are additive and versioned (schemaVersion) so existing
 * M1/M2 on-device data — shops, menu, cart, orders — is preserved.
 */
const KEY = "shwe-moung-hsat-m1-v1";
export const CURRENT_SCHEMA_VERSION = 11;

/** Upgrade a parsed stored state in place; pure enough to unit-test. */
export function migrateState(parsed: AppState): AppState {
  if (!parsed.cityName || parsed.cityName === "မြို့အမည် မသတ်မှတ်ရသေး") parsed.cityName = "မိုင်းဆတ်";
  if (!parsed.wards.some((w) => w.id === parsed.selectedWardId)) {
    parsed.selectedWardId = parsed.wards[0]?.id ?? "";
  }
  // Milestone 2 migration: existing M1 data gains orders + settings
  // without losing shops/menu/cart already stored on this device.
  if (!Array.isArray(parsed.orders)) parsed.orders = demoOrders();
  if (!parsed.settings || !Number.isFinite(parsed.settings.acceptTimeoutMinutes)) {
    parsed.settings = { acceptTimeoutMinutes: 10, commissionPercent: null };
  }
  // Milestone 3 migration (one-time, gated by schemaVersion so demo
  // riders/orders the user deletes do not come back): riders, commission
  // setting (unset), rider role-preview selection, and two labelled demo
  // orders (ready-unassigned + rider-assigned) if not already present.
  const version = Number.isFinite(parsed.schemaVersion) ? parsed.schemaVersion : 2;
  if (version < 3) {
    if (!Array.isArray(parsed.riders)) parsed.riders = demoRiders();
    if (parsed.settings.commissionPercent === undefined) parsed.settings.commissionPercent = null;
    if (parsed.currentRiderId === undefined) parsed.currentRiderId = null;
    const existingIds = new Set(parsed.orders.map((o) => o.id));
    const additions = demoOrdersM3().filter((o) => !existingIds.has(o.id));
    if (additions.length) parsed.orders = [...additions, ...parsed.orders];
  }
  // Section 1 migration (shop owner): every new shop/item/order field is
  // optional, so existing data needs no reshaping — only seed each shop's
  // ordered menuCategories from the categories its items already use, so
  // owner reordering has a stable list to work on. Nothing is removed.
  if (version < 4) {
    for (const shop of parsed.shops) {
      if (!Array.isArray(shop.menuCategories)) {
        const cats: string[] = [];
        for (const i of parsed.items) {
          if (i.shopId !== shop.id) continue;
          const c = (i.category || "အခြား").trim();
          if (c && !cats.includes(c)) cats.push(c);
        }
        shop.menuCategories = cats;
      }
      if (!Array.isArray(shop.closedDays)) shop.closedDays = [];
    }
  }
  // Section 2 migration (admin): settlement paid-marks start empty;
  // shop suspension fields are optional. Nothing is removed.
  if (version < 5) {
    if (!parsed.settlementMarks || typeof parsed.settlementMarks !== "object") {
      parsed.settlementMarks = {};
    }
  }
  // Section 3 migration (rider): online defaults to the admin active
  // flag; pickup checklist / rider notes are optional on orders.
  if (version < 6) {
    if (Array.isArray(parsed.riders)) {
      for (const r of parsed.riders) {
        if (r.isOnline === undefined) r.isOnline = r.isActive !== false;
      }
    }
    parsed.schemaVersion = CURRENT_SCHEMA_VERSION;
  }
  // Section 4 migration (customer): profile/addresses/favourites start
  // empty; cart/order item notes are optional. Nothing is removed.
  if (version < 7) {
    if (!parsed.customer || typeof parsed.customer !== "object") {
      parsed.customer = { name: "", phone: "", addresses: [], favouriteShopIds: [] };
    }
    parsed.schemaVersion = CURRENT_SCHEMA_VERSION;
  }
  // Shop-registration migration: existing shops were already live, so
  // they count as approved and belong to the on-device demo owner —
  // the owner section keeps managing them, customers keep seeing them.
  if (version < 8) {
    for (const shop of parsed.shops) {
      if (!shop.ownerId) { shop.ownerId = DEMO_OWNER_ID; shop.ownerName = DEMO_OWNER_NAME; }
      if (!shop.approvalStatus) shop.approvalStatus = "approved";
    }
    if (!Array.isArray(parsed.shopCategories) || parsed.shopCategories.length === 0) {
    parsed.shopCategories = ensureShopCategories(undefined, parsed.shops);
  }
  if (!parsed.currentOwnerId) parsed.currentOwnerId = DEMO_OWNER_ID;
    if (!parsed.currentOwnerName) parsed.currentOwnerName = DEMO_OWNER_NAME;
    parsed.schemaVersion = CURRENT_SCHEMA_VERSION;
  }
  // Shop-category migration: categories become admin-managed data.
  // Seed from the shipped defaults plus any category name existing
  // shops already use, so nothing a customer could tap disappears.
  if (version < 9) {
    parsed.shopCategories = ensureShopCategories(parsed.shopCategories, parsed.shops);
    parsed.schemaVersion = CURRENT_SCHEMA_VERSION;
  }
  // Shared-category + owner-page migration (v10):
  // 1) Menu-item categories join the one Admin-managed list, so an
  //    owner's category is never disconnected from Admin/customer.
  // 2) The shipped demo shops other than the first belonged to the demo
  //    owner, so the owner page showed other shops' name buttons. They
  //    now belong to their own labelled demo owners; the owner page
  //    shows only the signed-in owner's shop(s). User-applied shops and
  //    edited data are untouched (exact shipped demo ids only).
  if (version < 10) {
    parsed.shopCategories = ensureShopCategories(
      parsed.shopCategories, parsed.shops, parsed.items,
    );
    const demoOwners: Record<string, { id: string; name: string }> = {
      "shop-shan": { id: "owner-demo-shan", name: "နမူနာ ဆိုင်ရှင် (ရှမ်းဆိုင်)" },
      "shop-grill": { id: "owner-demo-grill", name: "နမူနာ ဆိုင်ရှင် (အကင်ဆိုင်)" },
      "shop-tea": { id: "owner-demo-tea", name: "နမူနာ ဆိုင်ရှင် (လက်ဖက်ရည်ဆိုင်)" },
    };
    for (const shop of parsed.shops) {
      const demo = demoOwners[shop.id];
      if (demo && shop.isDemo && shop.ownerId === DEMO_OWNER_ID) {
        shop.ownerId = demo.id;
        shop.ownerName = demo.name;
      }
    }
    parsed.schemaVersion = CURRENT_SCHEMA_VERSION;
  }
  // Production cutover (v11): remove only explicitly tagged demo fixtures.
  // Preserve all untagged/user-created records and shared wards still used
  // by non-demo shops. Remove demo child records and orphaned demo menu rows.
  if (version < 11) {
    const demoShopIds = new Set(parsed.shops.filter((shop) => shop.isDemo).map((shop) => shop.id));
    parsed.shops = parsed.shops.filter((shop) => !shop.isDemo);
    parsed.items = parsed.items.filter((item) => !item.isDemo && !demoShopIds.has(item.shopId));
    parsed.orders = parsed.orders.filter((order) => !order.isDemo);
    parsed.riders = (Array.isArray(parsed.riders) ? parsed.riders : []).filter((rider) => !rider.isDemo);
    const usedWardIds = new Set(parsed.shops.map((shop) => shop.wardId));
    parsed.wards = parsed.wards.filter((ward) => !ward.isDemo || usedWardIds.has(ward.id));
    if (!usedWardIds.has(parsed.selectedWardId)) parsed.selectedWardId = parsed.wards[0]?.id ?? "";
    // Older schema versions assigned every pre-registration shop to the
    // local demo-owner placeholder. If any non-demo shop still uses it,
    // preserve that owner scope but relabel it as legacy local ownership.
    const legacyOwnerShops = parsed.shops.filter((shop) => shop.ownerId === DEMO_OWNER_ID);
    if (legacyOwnerShops.length > 0) {
      for (const shop of legacyOwnerShops) shop.ownerName = "ယခင်စက်တွင်းပိုင်ရှင်";
      if (!parsed.currentOwnerId || parsed.currentOwnerId === DEMO_OWNER_ID) {
        parsed.currentOwnerId = DEMO_OWNER_ID;
        parsed.currentOwnerName = "ယခင်စက်တွင်းပိုင်ရှင်";
      }
    } else if (parsed.currentOwnerId === DEMO_OWNER_ID) {
      parsed.currentOwnerId = "";
      parsed.currentOwnerName = "";
    }
    parsed.schemaVersion = CURRENT_SCHEMA_VERSION;
  }
  // Defensive defaults for partially-shaped stored data.
  if (!Array.isArray(parsed.riders)) parsed.riders = [];
  if (parsed.currentRiderId === undefined) parsed.currentRiderId = null;
  if (parsed.settings.commissionPercent === undefined) parsed.settings.commissionPercent = null;
  if (!parsed.settlementMarks || typeof parsed.settlementMarks !== "object") parsed.settlementMarks = {};
  if (!parsed.customer || typeof parsed.customer !== "object") {
    parsed.customer = { name: "", phone: "", addresses: [], favouriteShopIds: [] };
  }
  if (!Array.isArray(parsed.customer.addresses)) parsed.customer.addresses = [];
  if (!Array.isArray(parsed.customer.favouriteShopIds)) parsed.customer.favouriteShopIds = [];
  if (typeof parsed.customer.name !== "string") parsed.customer.name = "";
  if (typeof parsed.customer.phone !== "string") parsed.customer.phone = "";
  if (typeof parsed.currentOwnerId !== "string") parsed.currentOwnerId = "";
  if (typeof parsed.currentOwnerName !== "string") parsed.currentOwnerName = "";
  return parsed;
}

export function loadState(): AppState {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return seedState();
    const parsed = JSON.parse(raw) as AppState;
    if (!parsed || !Array.isArray(parsed.wards) || !Array.isArray(parsed.shops) || !Array.isArray(parsed.items)) {
      return seedState();
    }
    return migrateState(parsed);
  } catch {
    return seedState();
  }
}

export function saveState(state: AppState): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Storage full (e.g. large photos) — keep the app usable in-memory.
  }
}

export function resetState(): AppState {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  return seedState();
}
