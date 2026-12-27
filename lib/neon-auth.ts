/**
 * Neon Managed Better Auth client.
 *
 * This module intentionally owns authentication only. Application data access
 * remains behind the Neon Function API; it must not use a browser DB client.
 */
import { createInternalNeonAuth } from "@neon/auth";
import { SupabaseAuthAdapter } from "@neon/auth/vanilla";

export const NEON_AUTH_URL =
  typeof process !== "undefined"
    ? (process.env.NEXT_PUBLIC_NEON_AUTH_URL ?? "").trim()
    : "";

export const isNeonAuthConfigured = NEON_AUTH_URL.length > 0;

/** Supabase-compatible auth method shapes ease the staged Supabase Auth cutover. */
type NeonAuthClient = {
  getJWTToken: () => Promise<string | null>;
  adapter: {
    getSession: () => Promise<{
      data: { session: { access_token: string } | null };
      error: Error | null;
    }>;
  };
};

// Keep the SDK's large Better Auth/Supabase compatibility declaration behind
// a narrow boundary. This avoids TypeScript 5.9 recursive declaration overflow
// while exposing only the method this app needs at the API boundary.
const createNeonAuthClient = createInternalNeonAuth as unknown as (
  url: string,
  config: { adapter: (url: string) => unknown },
) => NeonAuthClient;

export const neonAuth: NeonAuthClient | null = isNeonAuthConfigured
  ? createNeonAuthClient(NEON_AUTH_URL, {
      adapter: SupabaseAuthAdapter() as unknown as (url: string) => unknown,
    })
  : null;

/**
 * Return the short-lived Managed Auth JWT for Neon Function Bearer requests.
 * The Supabase-compatible session.access_token is also a JWT. This module
 * uses getJWTToken() as its single token boundary. Callers must not persist JWTs.
 */
export async function getNeonAuthAccessToken(): Promise<string | null> {
  if (!neonAuth) return null;
  return neonAuth.getJWTToken();
}