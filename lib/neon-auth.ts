/**
 * Neon Managed Better Auth client.
 *
 * This module intentionally owns authentication only. Application data access
 * remains behind the Neon Function API; it must not use a browser DB client.
 */
import { createInternalNeonAuth } from "@neon/auth";
import { BetterAuthVanillaAdapter, SupabaseAuthAdapter } from "@neon/auth/vanilla";

export const NEON_AUTH_URL =
  typeof process !== "undefined"
    ? (process.env.NEXT_PUBLIC_NEON_AUTH_URL ?? "").trim()
    : "";

export const isNeonAuthConfigured = NEON_AUTH_URL.length > 0;

type AuthError = Error | null;
type AuthResult = { data: { session: unknown | null }; error: AuthError };
type AuthCredentials = {
  email: string;
  password: string;
  options?: { data?: Record<string, string> };
};

export type NeonAuthAdapter = {
  signUp: (credentials: AuthCredentials) => Promise<AuthResult>;
  signInWithPassword: (credentials: { email: string; password: string }) => Promise<AuthResult>;
  getSession: () => Promise<{
    data: { session: { access_token: string } | null };
    error: AuthError;
  }>;
  signOut: () => Promise<{ error: AuthError }>;
  onAuthStateChange: (callback: (...args: unknown[]) => void) => {
    data: { subscription: { unsubscribe: () => void } };
  };
};

type NeonAuthClient = {
  getJWTToken: () => Promise<string | null>;
  adapter: NeonAuthAdapter;
};

type NeonAuthEmailOtpClient = {
  adapter: {
    emailOtp: {
      verifyEmail: (input: { email: string; otp: string }) => Promise<{ data: unknown; error: AuthError }>;
      sendVerificationOtp: (input: { email: string; type: "email-verification" }) => Promise<{ data: unknown; error: AuthError }>;
    };
  };
};

// Keep the SDK's large Better Auth/Supabase compatibility declaration behind
// a narrow boundary. This avoids TypeScript 5.9 recursive declaration overflow.
const createNeonAuthClient = createInternalNeonAuth as unknown as (
  url: string,
  config: { adapter: (url: string) => unknown },
) => NeonAuthClient;

export const neonAuth: NeonAuthClient | null = isNeonAuthConfigured
  ? createNeonAuthClient(NEON_AUTH_URL, {
      adapter: SupabaseAuthAdapter() as unknown as (url: string) => unknown,
    })
  : null;

// Keep the existing Supabase-compatible adapter for the app's auth/session flow.
// A separate Better Auth client exposes Managed Email OTP verification APIs.
const createNeonAuthEmailOtpClient = createInternalNeonAuth as unknown as (
  url: string,
  config: { adapter: (url: string) => unknown },
) => NeonAuthEmailOtpClient;

export const neonAuthEmailOtp: NeonAuthEmailOtpClient | null = isNeonAuthConfigured
  ? createNeonAuthEmailOtpClient(NEON_AUTH_URL, {
      adapter: BetterAuthVanillaAdapter() as unknown as (url: string) => unknown,
    })
  : null;

/** Return the SDK-managed short-lived JWT for Neon Function Bearer requests. */
export async function getNeonAuthAccessToken(): Promise<string | null> {
  if (!neonAuth) return null;
  return neonAuth.getJWTToken();
}


/** Request a Better Auth reset link without relying on the incomplete Supabase adapter wrapper. */
export async function requestNeonPasswordReset(email: string, redirectTo: string): Promise<void> {
  if (!isNeonAuthConfigured) throw new Error("Neon Auth is not configured");
  const response = await fetch(`${NEON_AUTH_URL}/request-password-reset`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "include",
    cache: "no-store",
    body: JSON.stringify({ email, redirectTo }),
  });
  if (!response.ok) throw new Error("Password reset request could not be processed");
}

/** Complete a reset using the single-use token delivered to the account email. */
export async function completeNeonPasswordReset(token: string, newPassword: string): Promise<void> {
  if (!isNeonAuthConfigured) throw new Error("Neon Auth is not configured");
  const response = await fetch(`${NEON_AUTH_URL}/reset-password`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "include",
    cache: "no-store",
    body: JSON.stringify({ token, newPassword }),
  });
  if (!response.ok) throw new Error("Reset link is invalid, expired, or could not be used");
}
