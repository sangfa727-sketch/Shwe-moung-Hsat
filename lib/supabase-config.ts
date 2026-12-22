/**
 * Legacy Supabase adapter configuration.
 *
 * Shwe Mong Hsat uses Neon as its only approved backend. Keep the legacy
 * adapter disabled even if stale Supabase environment variables are present.
 * This guard prevents accidental activation while remaining source files are
 * retired in a separately tested cleanup.
 */
export const SUPABASE_URL = "";
export const SUPABASE_ANON_KEY = "";

/** Retained temporarily for legacy imports; never reads or activates Supabase. */
export function supabaseConfig(): { url: string; anonKey: string } {
  return { url: "", anonKey: "" };
}

/** Supabase is intentionally disabled for this Neon-only application. */
export function isSupabaseConfigured(
  _cfg?: { url: string; anonKey: string },
): boolean {
  return false;
}
