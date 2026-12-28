import { getNeonAuthAccessToken } from "./neon-auth";
import type { Profile } from "./supabase";

export const NEON_API_URL =
  typeof process !== "undefined" ? (process.env.NEXT_PUBLIC_NEON_API_URL ?? "").trim() : "";

export class NeonApiError extends Error {
  constructor(message: string, readonly status: number, readonly requestId?: string) {
    super(message);
    this.name = "NeonApiError";
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export async function neonApiRequest<T>(
  path: string,
  options: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown; fetchFn?: FetchLike } = {},
): Promise<T> {
  const base = NEON_API_URL.replace(/\/+$/, "");
  if (!base) throw new Error("Neon API is not configured");
  if (!path.startsWith("/") || path.startsWith("//")) throw new Error("Invalid API path");

  const token = await getNeonAuthAccessToken();
  if (!token) throw new NeonApiError("Authentication required", 401);

  const headers = new Headers({ Authorization: `Bearer ${token}`, Accept: "application/json" });
  if (options.body !== undefined) headers.set("Content-Type", "application/json");

  const fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
  const response = await fetchFn(`${base}${path}`, {
    method: options.method ?? "GET",
    headers,
    cache: "no-store",
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });

  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const data = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
    const message = typeof data.error === "string" ? data.error : "Neon API request failed";
    throw new NeonApiError(message, response.status,
      typeof data.requestId === "string" ? data.requestId : undefined);
  }
  return payload as T;
}

export interface NeonProfile {
  user_id: string;
  display_name: string | null;
  phone: string | null;
}

interface NeonMeResponse {
  user: NeonProfile;
  roles: string[];
  resources?: {
    shops?: Array<{ id: string; name: string; approval_status: string; is_suspended: boolean }>;
    rider?: { id: string; name: string; phone: string; is_active: boolean; is_online: boolean };
  };
  authorities?: { appOwner?: boolean };
  requestId: string;
}

/**
 * The server is the only role authority. Probe the supported contexts and
 * accept only the one exact context for which /v1/me returns 200.
 */
export async function fetchNeonProfile(): Promise<Profile> {
  let lastForbidden: NeonApiError | null = null;
  // Customer context can bootstrap a Customer profile; probe read-only privileged
  // contexts first so a privileged account is never accidentally bootstrapped.
  for (const context of ["shop_owner", "rider", "admin", "customer"] as const) {
    try {
      const result = await neonApiRequest<NeonMeResponse>(`/v1/me?context=${context}`);
      if (result.roles.length !== 1 || result.roles[0] !== context) {
        throw new Error("Server returned an invalid account role");
      }
      const shopRows = result.resources?.shops ?? [];
      if (context === "shop_owner" && (!Array.isArray(shopRows)
        || shopRows.some((shop) => !shop || typeof shop.id !== "string" || !shop.id.trim()))) {
        throw new Error("Server returned invalid Shop Owner resources");
      }
      if (context === "rider" && !result.resources?.rider?.id) {
        throw new Error("Rider account has no provisioned Rider resource");
      }
      return {
        id: result.user.user_id,
        role: context,
        ...(context === "admin" ? { appOwner: result.authorities?.appOwner === true } : {}),
        name: result.user.display_name || (context === "rider" ? result.resources?.rider?.name ?? "" : ""),
        phone: result.user.phone || (context === "rider" ? result.resources?.rider?.phone ?? "" : ""),
        shopId: context === "shop_owner" ? shopRows[0]?.id ?? null : null,
        ...(context === "shop_owner" ? { shopIds: shopRows.map((shop) => shop.id) } : {}),
        riderId: context === "rider" ? result.resources!.rider!.id : null,
        ...(context === "rider" ? { rider: {
          id: result.resources!.rider!.id,
          name: result.resources!.rider!.name,
          phone: result.resources!.rider!.phone,
          vehicleNote: "",
          isActive: result.resources!.rider!.is_active,
          isOnline: result.resources!.rider!.is_online,
          isDemo: false,
        } } : {}),
      };
    } catch (error) {
      if (error instanceof NeonApiError && error.status === 403) {
        lastForbidden = error;
        continue;
      }
      throw error;
    }
  }
  throw lastForbidden ?? new NeonApiError("Account is not provisioned for this app", 403);
}


/** Bootstrap the one designated App Owner after server-side email verification. */
export async function bootstrapNeonOwner(profile: { name: string; phone?: string }): Promise<{ owner: true }> {
  return neonApiRequest<{ owner: true }>("/v1/owner/bootstrap", {
    method: "POST",
    body: { name: profile.name, phone: profile.phone ?? "" },
  });
}


/** Upload an authenticated binary body without JSON serialization. */
export async function neonApiUpload<T>(
  path: string,
  file: Blob,
  options: { fetchFn?: FetchLike } = {},
): Promise<T> {
  const base = NEON_API_URL.replace(/\/+$/, "");
  if (!base) throw new Error("Neon API is not configured");
  if (!path.startsWith("/") || path.startsWith("//")) throw new Error("Invalid API path");
  if (!(file instanceof Blob) || file.size === 0) throw new Error("Invalid upload file");
  const token = await getNeonAuthAccessToken();
  if (!token) throw new NeonApiError("Authentication required", 401);
  const headers = new Headers({
    Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": file.type,
  });
  const fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
  const response = await fetchFn(`${base}${path}`, {
    method: "PUT", headers, body: file, cache: "no-store",
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const data = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
    throw new NeonApiError(typeof data.error === "string" ? data.error : "Neon API upload failed",
      response.status, typeof data.requestId === "string" ? data.requestId : undefined);
  }
  return payload as T;
}
