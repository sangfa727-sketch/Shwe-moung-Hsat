import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createInternalNeonAuth: vi.fn(),
  adapter: vi.fn(() => ({})),
  getSession: vi.fn(),
}));

vi.mock("@neon/auth", () => ({
  createInternalNeonAuth: mocks.createInternalNeonAuth,
}));
vi.mock("@neon/auth/vanilla", () => ({
  SupabaseAuthAdapter: mocks.adapter,
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.clearAllMocks();
});

describe("Neon Managed Auth client", () => {
  it("fails closed when the public Auth URL is missing", async () => {
    vi.stubEnv("NEXT_PUBLIC_NEON_AUTH_URL", "");
    const auth = await import("../neon-auth");

    expect(auth.isNeonAuthConfigured).toBe(false);
    expect(auth.neonAuth).toBeNull();
    expect(await auth.getNeonAuthAccessToken()).toBeNull();
    expect(mocks.createInternalNeonAuth).not.toHaveBeenCalled();
  });

  it("uses the Supabase-compatible auth adapter and returns the SDK-managed JWT", async () => {
    const getJWTToken = vi.fn().mockResolvedValue("test-jwt");
    mocks.createInternalNeonAuth.mockReturnValue({
      adapter: { getSession: mocks.getSession },
      getJWTToken,
    });
    vi.stubEnv(
      "NEXT_PUBLIC_NEON_AUTH_URL",
      "https://example.neonauth.aws.neon.tech/app/auth",
    );

    const auth = await import("../neon-auth");
    expect(auth.isNeonAuthConfigured).toBe(true);
    expect(mocks.createInternalNeonAuth).toHaveBeenCalledWith(
      "https://example.neonauth.aws.neon.tech/app/auth",
      { adapter: {} },
    );
    expect(await auth.getNeonAuthAccessToken()).toBe("test-jwt");
    expect(getJWTToken).toHaveBeenCalledOnce();
  });

  it("surfaces JWT retrieval errors instead of silently issuing an unauthenticated request", async () => {
    const tokenError = new Error("token unavailable");
    mocks.createInternalNeonAuth.mockReturnValue({
      adapter: { getSession: mocks.getSession },
      getJWTToken: vi.fn().mockRejectedValue(tokenError),
    });
    vi.stubEnv("NEXT_PUBLIC_NEON_AUTH_URL", "https://example.neonauth.aws.neon.tech/app/auth");

    const auth = await import("../neon-auth");
    await expect(auth.getNeonAuthAccessToken()).rejects.toThrow("token unavailable");
  });
});