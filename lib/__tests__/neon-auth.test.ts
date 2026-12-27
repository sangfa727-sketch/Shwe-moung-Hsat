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

  it("exposes Supabase-compatible sign-up, sign-in, session, sign-out, and auth-state methods", async () => {
    const callback = vi.fn();
    const unsubscribe = vi.fn();
    const signUp = vi.fn().mockResolvedValue({ data: { session: { access_token: "signup-token" } }, error: null });
    const signInWithPassword = vi.fn().mockResolvedValue({ data: { session: { access_token: "signin-token" } }, error: null });
    const getSession = vi.fn().mockResolvedValue({ data: { session: { access_token: "restored-token" } }, error: null });
    const signOut = vi.fn().mockResolvedValue({ error: null });
    const onAuthStateChange = vi.fn().mockReturnValue({ data: { subscription: { unsubscribe } } });
    mocks.createInternalNeonAuth.mockReturnValue({
      adapter: { signUp, signInWithPassword, getSession, signOut, onAuthStateChange },
      getJWTToken: vi.fn().mockResolvedValue("test-jwt"),
    });
    vi.stubEnv("NEXT_PUBLIC_NEON_AUTH_URL", "https://example.neonauth.aws.neon.tech/app/auth");

    const auth = await import("../neon-auth");
    expect(auth.neonAuth).not.toBeNull();
    if (!auth.neonAuth) throw new Error("Expected configured Neon Auth client");

    const credentials = { email: "person@example.com", password: "secure-pass", options: { data: { name: "Person", phone: "09123456789" } } };
    await expect(auth.neonAuth.adapter.signUp(credentials)).resolves.toMatchObject({ data: { session: { access_token: "signup-token" } }, error: null });
    await expect(auth.neonAuth.adapter.signInWithPassword({ email: credentials.email, password: credentials.password })).resolves.toMatchObject({ data: { session: { access_token: "signin-token" } }, error: null });
    await expect(auth.neonAuth.adapter.getSession()).resolves.toMatchObject({ data: { session: { access_token: "restored-token" } }, error: null });
    await expect(auth.neonAuth.adapter.signOut()).resolves.toEqual({ error: null });
    const listener = auth.neonAuth.adapter.onAuthStateChange(callback);
    listener.data.subscription.unsubscribe();

    expect(signUp).toHaveBeenCalledWith(credentials);
    expect(signInWithPassword).toHaveBeenCalledWith({ email: credentials.email, password: credentials.password });
    expect(getSession).toHaveBeenCalledOnce();
    expect(signOut).toHaveBeenCalledOnce();
    expect(onAuthStateChange).toHaveBeenCalledWith(callback);
    expect(unsubscribe).toHaveBeenCalledOnce();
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