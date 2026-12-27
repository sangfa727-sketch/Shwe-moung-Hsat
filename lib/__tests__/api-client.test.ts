import { afterEach, describe, expect, it, vi } from "vitest";

const getToken = vi.hoisted(() => vi.fn());
vi.mock("../neon-auth", () => ({ getNeonAuthAccessToken: getToken }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.resetAllMocks();
});

describe("Neon API client", () => {
  it("fails closed without an API URL or JWT", async () => {
    vi.stubEnv("NEXT_PUBLIC_NEON_API_URL", "");
    let api = await import("../api-client");
    await expect(api.neonApiRequest("/v1/me")).rejects.toThrow("not configured");

    // NEON_API_URL is intentionally captured at module initialization.
    // Re-import after changing the environment to exercise the JWT guard.
    vi.stubEnv("NEXT_PUBLIC_NEON_API_URL", "https://api.example.test");
    vi.resetModules();
    api = await import("../api-client");
    getToken.mockResolvedValueOnce(null);
    await expect(api.neonApiRequest("/v1/me")).rejects.toMatchObject({ status: 401 });
  });

  it("sends the short-lived JWT and disables caching", async () => {
    vi.stubEnv("NEXT_PUBLIC_NEON_API_URL", "https://api.example.test/");
    getToken.mockResolvedValueOnce("jwt-value");
    const fetchFn = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ user: { user_id: "u1" }, roles: ["customer"], requestId: "r1" }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ));
    const api = await import("../api-client");

    const result = await api.neonApiRequest("/v1/me?context=customer", { fetchFn });
    expect(result).toMatchObject({ roles: ["customer"] });
    expect(fetchFn).toHaveBeenCalledWith("https://api.example.test/v1/me?context=customer",
      expect.objectContaining({
        cache: "no-store",
        headers: expect.any(Headers),
      }));
    const init = fetchFn.mock.calls[0][1] as RequestInit;
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer jwt-value");
  });

  it("surfaces safe API errors and rejects malformed paths", async () => {
    vi.stubEnv("NEXT_PUBLIC_NEON_API_URL", "https://api.example.test");
    getToken.mockResolvedValue("jwt-value");
    const api = await import("../api-client");
    await expect(api.neonApiRequest("//evil.test")).rejects.toThrow("Invalid API path");

    const fetchFn = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ error: "Account is not provisioned for this app", requestId: "req-2" }),
      { status: 403, headers: { "Content-Type": "application/json" } },
    ));
    await expect(api.neonApiRequest("/v1/me", { fetchFn })).rejects.toMatchObject({
      name: "NeonApiError", status: 403, requestId: "req-2",
    });
  });
});
