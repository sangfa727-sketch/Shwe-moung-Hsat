import type { AppState } from "./types";
import { seedState } from "./seed";

/**
 * Data layer for Milestone 1.
 *
 * Planned backend is Supabase (see supabase/schema.sql), but no Supabase
 * project/keys exist yet, so M1 persists on-device in localStorage.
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
