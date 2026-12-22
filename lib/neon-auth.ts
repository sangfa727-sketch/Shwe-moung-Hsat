import { createAuthClient } from "@neon/auth";
import { BetterAuthReactAdapter } from "@neon/auth/react/adapters";
import { parsePersistedRoles } from "./app-shells";

export const NEON_AUTH_URL = (process.env.NEXT_PUBLIC_NEON_AUTH_URL || "").replace(/\/$/, "");
export const NEON_API_URL = (process.env.NEXT_PUBLIC_NEON_API_URL || "").replace(/\/$/, "");
export const isNeonAuthConfigured = (): boolean => Boolean(NEON_AUTH_URL && NEON_API_URL);

// Keep an inert URL for build-time module initialization; auth UI stays disabled without both public URLs.
export const neonAuth = createAuthClient(NEON_AUTH_URL || "http://localhost/disabled-neon-auth", {
  adapter: BetterAuthReactAdapter(),
});

export type AppRole = "customer" | "shop_owner" | "rider" | "admin";
export interface NeonAppProfile {
  id: string;
  role: AppRole;
  name: string;
  phone: string;
  shopId: string | null;
  riderId: string | null;
  roles: AppRole[];
  roleRequest: { requested_role: "shop_owner" | "rider"; status: "pending" | "approved" | "rejected" } | null;
}

async function apiToken(): Promise<string> {
  const { data, error } = await neonAuth.token();
  if (error || !data?.token) throw new Error("Authentication token မရရှိပါ");
  return data.token;
}

export async function loadNeonProfile(): Promise<NeonAppProfile> {
  const token = await apiToken();
  const response = await fetch(`${NEON_API_URL}/v1/me`, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Profile ဖတ်မရပါ");
  const roles = parsePersistedRoles(body.roles);
  const role: AppRole = roles.includes("admin") ? "admin"
    : roles.includes("shop_owner") ? "shop_owner"
    : roles.includes("rider") ? "rider" : "customer";
  return {
    id: String(body.user?.user_id ?? ""),
    role,
    name: String(body.user?.display_name ?? ""),
    phone: String(body.user?.phone ?? ""),
    shopId: null,
    riderId: null,
    roles,
    roleRequest: body.roleRequest ?? null,
  };
}

export async function saveNeonProfile(input: { name: string; phone: string }): Promise<void> {
  const token = await apiToken();
  const response = await fetch(`${NEON_API_URL}/v1/me`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store",
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Profile မသိမ်းနိုင်ပါ");
}

export async function submitRoleRequest(input: {
  role: "shop_owner" | "rider";
  name: string;
  phone: string;
  shopName?: string;
  vehicleNote?: string;
}): Promise<void> {
  const token = await apiToken();
  const response = await fetch(`${NEON_API_URL}/v1/role-requests`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store",
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Role request မတင်နိုင်ပါ");
}

/** Request a managed Neon Auth password-reset OTP. The Managed SDK owns delivery and token handling. */
export async function requestPasswordResetOtp(email: string): Promise<void> {
  type ResetRequestClient = {
    forgetPassword: {
      emailOtp(input: { email: string }): Promise<{ error?: { message?: string } | null }>;
    };
  };
  const client = neonAuth as unknown as ResetRequestClient;
  const { error } = await client.forgetPassword.emailOtp({ email });
  if (error) throw new Error(error.message || "Password reset code မပို့နိုင်ပါ");
}

/** Complete a password reset using the six-digit code sent by Neon Auth. */
export async function resetPasswordWithOtp(input: {
  email: string;
  otp: string;
  password: string;
}): Promise<void> {
  type ResetClient = {
    emailOtp: {
      resetPassword(input: { email: string; otp: string; password: string }): Promise<{ error?: { message?: string } | null }>;
    };
  };
  const client = neonAuth as unknown as ResetClient;
  const { error } = await client.emailOtp.resetPassword(input);
  if (error) throw new Error(error.message || "Password ပြန်လည်သတ်မှတ်၍ မရပါ");
}

export function neonAuthErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (message.includes("invalid email or password") || message.includes("invalid password")) return "Email သို့မဟုတ် Password မှားနေပါတယ်";
  if (message.includes("already exists") || message.includes("already been taken")) return "ဒီ Email နဲ့ အကောင့်ရှိပြီးသားပါ — Login ဝင်ပါ";
  if (message.includes("password")) return "Password အနည်းဆုံး ၈ လုံး ထည့်ပေးပါ";
  if (message.includes("rate limit") || message.includes("too many")) return "ခဏစောင့်ပြီး ပြန်ကြိုးစားပေးပါ";
  if (message.includes("fetch") || message.includes("network")) return "အင်တာနက် ချိတ်ဆက်မှု စစ်ပေးပါ";
  return "လုပ်ဆောင်မှု မအောင်မြင်ပါ — အချက်အလက်ကို စစ်ပြီး ပြန်ကြိုးစားပါ";
}
