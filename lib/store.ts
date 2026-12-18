import type { AppState } from "./types";
import { demoOrders, seedState } from "./seed";

/**
 * Data layer (Milestone 1-2).
 *
 * Planned backend is Supabase (see supabase/schema.sql), but no Supabase
 * project/keys exist yet, so the app persists on-device in localStorage.
 * Every visible action really works and survives reload on this device;
 * nothing here fakes sync or auth. When Supabase is connected, swap this
 * repository implementation — the UI only talks to these two functions.
 */
const KEY = "shwe-moung-hsat-m1-v1";

export function loadState(): AppState {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return seedState();
    const parsed = JSON.parse(raw) as AppState;
    if (!parsed || !Array.isArray(parsed.wards) || !Array.isArray(parsed.shops) || !Array.isArray(parsed.items)) {
      return seedState();
    }
    if (!parsed.cityName || parsed.cityName === "မြို့အမည် မသတ်မှတ်ရသေး") parsed.cityName = "မိုင်းဆတ်";
    if (!parsed.wards.some((w) => w.id === parsed.selectedWardId)) {
      parsed.selectedWardId = parsed.wards[0]?.id ?? "";
    }
    // Milestone 2 migration: existing M1 data gains orders + settings
    // without losing shops/menu/cart already stored on this device.
    if (!Array.isArray(parsed.orders)) parsed.orders = demoOrders();
    if (!parsed.settings || !Number.isFinite(parsed.settings.acceptTimeoutMinutes)) {
      parsed.settings = { acceptTimeoutMinutes: 10 };
    }
    return parsed;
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
