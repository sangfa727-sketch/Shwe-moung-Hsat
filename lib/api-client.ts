import { getNeonAuthAccessToken } from "./neon-auth";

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
  display_name: string;
  phone: string;
}

export async function fetchNeonProfile(context: "customer" | "shop_owner" | "rider" = "customer") {
  return neonApiRequest<{ user: NeonProfile; roles: string[]; requestId: string }>(
    `/v1/me?context=${context}`,
  );
}
