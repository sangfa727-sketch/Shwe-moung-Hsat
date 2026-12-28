import { afterEach, describe, expect, it, vi } from "vitest";

const getToken = vi.hoisted(() => vi.fn());
vi.mock("../neon-auth", () => ({ getNeonAuthAccessToken: getToken }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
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
  it("resolves the exact server-provisioned role and maps its resource IDs", async () => {
    vi.stubEnv("NEXT_PUBLIC_NEON_API_URL", "https://api.example.test");
    getToken.mockResolvedValue("jwt-value");
    const customer = new Response(JSON.stringify({
      user: { user_id: "u-owner", display_name: "Owner", phone: "09123456789" },
      roles: ["shop_owner"],
      resources: { shops: [{ id: "shop-1", name: "Shop", approval_status: "approved", is_suspended: false }] },
      requestId: "owner-ok",
    }), { status: 200, headers: { "Content-Type": "application/json" } });
    const fetchMock = vi.fn().mockResolvedValueOnce(customer);
    vi.stubGlobal("fetch", fetchMock);

    const api = await import("../api-client");
    await expect(api.fetchNeonProfile()).resolves.toEqual({
      id: "u-owner", role: "shop_owner", name: "Owner", phone: "09123456789",
      shopId: "shop-1", shopIds: ["shop-1"], riderId: null,
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith("https://api.example.test/v1/me?context=shop_owner", expect.any(Object));
  });

  it("maps App Owner as a separate authority on the exact Admin role", async () => {
    vi.stubEnv("NEXT_PUBLIC_NEON_API_URL", "https://api.example.test");
    getToken.mockResolvedValue("jwt-value");
    const forbidden = () => new Response(JSON.stringify({ error: "Account is not provisioned for this app" }), { status: 403 });
    const admin = new Response(JSON.stringify({
      user: { user_id: "u-owner", display_name: "Owner", phone: null },
      roles: ["admin"], resources: {}, authorities: { appOwner: true }, requestId: "owner-admin",
    }), { status: 200, headers: { "Content-Type": "application/json" } });
    const fetchMock = vi.fn().mockResolvedValueOnce(forbidden()).mockResolvedValueOnce(forbidden()).mockResolvedValueOnce(admin);
    vi.stubGlobal("fetch", fetchMock);
    const api = await import("../api-client");
    await expect(api.fetchNeonProfile()).resolves.toMatchObject({
      id: "u-owner", role: "admin", appOwner: true, shopId: null, riderId: null,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock).toHaveBeenLastCalledWith("https://api.example.test/v1/me?context=admin", expect.any(Object));
  });

  it("maps multiple owned shops without weakening the exact single-role check", async () => {
    vi.stubEnv("NEXT_PUBLIC_NEON_API_URL", "https://api.example.test");
    getToken.mockResolvedValue("jwt-value");
    const twoShops = new Response(JSON.stringify({
      user: { user_id: "u-owner", display_name: "Owner", phone: null },
      roles: ["shop_owner"],
      resources: { shops: [
        { id: "shop-1", name: "One", approval_status: "approved", is_suspended: false },
        { id: "shop-2", name: "Two", approval_status: "pending", is_suspended: false },
      ] },
      requestId: "owner-multi",
    }), { status: 200, headers: { "Content-Type": "application/json" } });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(twoShops));
    const api = await import("../api-client");
    await expect(api.fetchNeonProfile()).resolves.toMatchObject({
      id: "u-owner", role: "shop_owner", shopId: "shop-1", shopIds: ["shop-1", "shop-2"],
    });

    vi.resetModules();
    const noShops = new Response(JSON.stringify({
      user: { user_id: "u-owner", display_name: "Owner", phone: null },
      roles: ["shop_owner"], resources: { shops: [] }, requestId: "owner-no-shops",
    }), { status: 200, headers: { "Content-Type": "application/json" } });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(noShops));
    const apiWithoutShops = await import("../api-client");
    await expect(apiWithoutShops.fetchNeonProfile()).resolves.toMatchObject({
      role: "shop_owner", shopId: null, shopIds: [],
    });

    vi.resetModules();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        user: { user_id: "u-owner", display_name: "Owner", phone: null },
        roles: ["shop_owner", "customer"], resources: { shops: [] },
      }), { status: 200, headers: { "Content-Type": "application/json" } }),
    ));
    const apiInvalidRole = await import("../api-client");
    await expect(apiInvalidRole.fetchNeonProfile()).rejects.toThrow("invalid account role");

    vi.resetModules();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: "Account is not provisioned for this app" }), { status: 403 }),
    ));
    const apiAgain = await import("../api-client");
    await expect(apiAgain.fetchNeonProfile()).rejects.toMatchObject({ status: 403 });
  });

});


describe("Neon binary upload", () => {
  it("sends the authenticated file as a raw PUT body without JSON encoding", async () => {
    vi.stubEnv("NEXT_PUBLIC_NEON_API_URL", "https://api.example.test/");
    getToken.mockResolvedValueOnce("upload-jwt");
    const file = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" });
    const fetchFn = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      photoUrl: "https://storage.example.test/image.png", objectKey: "categories/image.png", sizeBytes: 4,
    }), { status: 201, headers: { "Content-Type": "application/json" } }));
    const api = await import("../api-client");
    await expect(api.neonApiUpload("/v1/admin/categories/images", file, { fetchFn }))
      .resolves.toMatchObject({ sizeBytes: 4 });
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.example.test/v1/admin/categories/images");
    expect(init.method).toBe("PUT");
    expect(init.body).toBe(file);
    expect(init.cache).toBe("no-store");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer upload-jwt");
    expect(new Headers(init.headers).get("Content-Type")).toBe("image/png");
  });
});
