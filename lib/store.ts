import type { AppState } from "./types";
import { demoOrders, demoOrdersM3, demoRiders, seedState } from "./seed";
import { DEMO_OWNER_ID, DEMO_OWNER_NAME } from "./shop-registration";
import { ensureShopCategories } from "./shop-categories";

/**
 * Legacy device-local data layer (Milestones 1-3).
 *
 * Authentication, user profiles, and role requests now use Neon. This
 * repository still stores the operational/demo AppState in localStorage;
 * it is not a Neon-backed, cross-device, or multi-tenant data repository.
 * Do not treat local records as authoritative server data or as an
 * authorization boundary. Operational Neon APIs and tenant-scoped RLS
 * must be implemented before these records can be moved to production use.
 *
 * Migrations are additive and versioned (schemaVersion) so existing
 * on-device shops, menu, cart, and orders are preserved.
 */
export const STATE_STORAGE_KEY = "shwe-moung-hsat-m1-v1";
const KEY = STATE_STORAGE_KEY;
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
  // Production cutover (v11): new installs now start with an empty seedState().
  // Do not purge legacy records based only on isDemo: edit forms intentionally
  // preserve that marker, so a previously customized shop/item/order/rider can
  // still be tagged as demo. Deleting by marker would silently destroy user data.
  // Keep existing local data intact; Neon Auth mode separately avoids hydrating
  // this device-local store until a user-scoped backend repository exists.
  if (version < 11) {
    // Preserve all legacy records: isDemo is not a reliable ownership marker
    // because edit flows historically retained it on user-customized records.
    // Keep the legacy owner label migration without deleting business data.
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

/**
 * Validate the minimum structural contract required before migration.
 * Older v1 records may not contain orders (the migration creates them),
 * but every supported stored version must retain a cart with a lines array.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasString(record: Record<string, unknown>, key: string): boolean {
  return typeof record[key] === "string";
}

function hasFiniteNumber(record: Record<string, unknown>, key: string): boolean {
  return typeof record[key] === "number" && Number.isFinite(record[key]);
}

/**
 * Validate every nested collection that migrations and operational helpers
 * dereference. Invalid snapshots are retained byte-for-byte and never saved
 * over; this is deliberately structural, not a replacement for domain rules.
 */
export function isValidStoredStateShape(value: unknown): value is AppState {
  if (!isRecord(value)) return false;
  const candidate = value;
  if (candidate.schemaVersion !== undefined &&
      (!Number.isSafeInteger(candidate.schemaVersion) || (candidate.schemaVersion as number) < 1)) return false;
  if (!hasString(candidate, "cityName") ||
      !hasString(candidate, "selectedWardId") ||
      !Array.isArray(candidate.wards) ||
      !Array.isArray(candidate.shops) ||
      !Array.isArray(candidate.items)) return false;

  if (!candidate.wards.every((entry) => isRecord(entry) &&
      hasString(entry, "id") && hasString(entry, "name") &&
      hasFiniteNumber(entry, "deliveryFee") && hasFiniteNumber(entry, "deliveryMinutes"))) return false;

  if (!candidate.shops.every((entry) => isRecord(entry) &&
      hasString(entry, "id") && hasString(entry, "name") &&
      hasString(entry, "wardId") && hasString(entry, "category") &&
      hasString(entry, "description") && hasFiniteNumber(entry, "prepMinutes") &&
      typeof entry.isOpen === "boolean" &&
      (entry.menuCategories === undefined || (Array.isArray(entry.menuCategories) && entry.menuCategories.every((x) => typeof x === "string"))) &&
      (entry.closedDays === undefined || (Array.isArray(entry.closedDays) && entry.closedDays.every((x) => Number.isInteger(x)))))) return false;

  if (!candidate.items.every((entry) => isRecord(entry) &&
      hasString(entry, "id") && hasString(entry, "shopId") &&
      hasString(entry, "name") && hasFiniteNumber(entry, "price") &&
      hasString(entry, "category") && hasString(entry, "description") &&
      typeof entry.isAvailable === "boolean" &&
      (entry.options === undefined || (Array.isArray(entry.options) && entry.options.every((x) => typeof x === "string"))) &&
      (entry.optionPrices === undefined || (isRecord(entry.optionPrices) &&
        Object.values(entry.optionPrices).every((price) =>
          typeof price === "number" && Number.isSafeInteger(price) && price >= 0
        ))))) return false;

  if (!isRecord(candidate.cart) ||
      !(candidate.cart.shopId === null || typeof candidate.cart.shopId === "string") ||
      !Array.isArray(candidate.cart.lines) ||
      !candidate.cart.lines.every((line) => isRecord(line) &&
        hasString(line, "itemId") && Number.isSafeInteger(line.qty) && (line.qty as number) >= 1 &&
        (line.option === undefined || typeof line.option === "string") &&
        (line.note === undefined || typeof line.note === "string"))) return false;

  if (Number.isFinite(candidate.schemaVersion) && (candidate.schemaVersion as number) >= 2) {
    if (!Array.isArray(candidate.orders)) return false;
  }
  if (candidate.orders !== undefined && (!Array.isArray(candidate.orders) ||
      !candidate.orders.every((entry) => isRecord(entry) &&
        hasString(entry, "id") && hasString(entry, "shopId") &&
        hasString(entry, "status") && Array.isArray(entry.items) &&
        entry.items.every((item) => isRecord(item) &&
          hasString(item, "itemId") && hasString(item, "name") &&
          hasFiniteNumber(item, "unitPrice") && Number.isSafeInteger(item.qty)) &&
        Array.isArray(entry.history) &&
        entry.history.every((event) => isRecord(event) &&
          hasString(event, "status") && hasFiniteNumber(event, "at"))))) return false;

  if (candidate.riders !== undefined && (!Array.isArray(candidate.riders) ||
      !candidate.riders.every((entry) => isRecord(entry) &&
        hasString(entry, "id") && hasString(entry, "name") &&
        hasString(entry, "phone") && hasString(entry, "vehicleNote") &&
        typeof entry.isActive === "boolean"))) return false;

  if (candidate.settings !== undefined && (!isRecord(candidate.settings) ||
      !hasFiniteNumber(candidate.settings, "acceptTimeoutMinutes") ||
      !(candidate.settings.commissionPercent === null ||
        (typeof candidate.settings.commissionPercent === "number" && Number.isFinite(candidate.settings.commissionPercent))))) return false;

  return true;
}

export interface LoadedStateSnapshot {
  state: AppState;
  /** Exact raw value observed before this tab starts editing. */
  snapshot: string | null;
  /** False when stored data could not be parsed safely; never overwrite it. */
  canPersist: boolean;
}

export function loadStateWithSnapshot(): LoadedStateSnapshot {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
    if (!raw) return { state: seedState(), snapshot: null, canPersist: true };
    const parsed: unknown = JSON.parse(raw);
    if (!isValidStoredStateShape(parsed)) {
      // Keep the original bytes untouched; a partial/corrupt state must never
      // be silently replaced by a fresh seed on the next persistence cycle.
      return { state: seedState(), snapshot: raw, canPersist: false };
    }
    return { state: migrateState(parsed), snapshot: raw, canPersist: true };
  } catch {
    return { state: seedState(), snapshot: raw, canPersist: false };
  }
}

export function loadState(): AppState {
  return loadStateWithSnapshot().state;
}

export type SaveStateResult =
  | { ok: true; snapshot: string }
  | { ok: false; reason: "conflict" | "unavailable" };

/**
 * Cross-tab compare-and-set protected by the origin-wide Web Locks API.
 * Never overwrite a value this tab did not last observe; callers must stop
 * persisting and surface a reload warning after a conflict.
 */
export async function saveStateIfUnchanged(
  state: AppState,
  expectedSnapshot: string | null,
  storage: Pick<Storage, "getItem" | "setItem"> = window.localStorage,
  locks: Pick<LockManager, "request"> | undefined = navigator.locks,
): Promise<SaveStateResult> {
  // Without cross-tab locking, a read/compare/write sequence is not atomic
  // across separate browser agents. Fail closed instead of risking data loss.
  if (!locks) return { ok: false, reason: "unavailable" };
  try {
    return await locks.request("shwe-moung-hsat-local-state-write", async () => {
      if (storage.getItem(KEY) !== expectedSnapshot) return { ok: false, reason: "conflict" };
      const snapshot = JSON.stringify(state);
      storage.setItem(KEY, snapshot);
      return { ok: true, snapshot };
    });
  } catch {
    // Storage full/unavailable or lock request failed — never claim success.
    return { ok: false, reason: "unavailable" };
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
