import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createInternalNeonAuth: vi.fn(),
  adapter: vi.fn(() => ({})),
  betterAuthAdapter: vi.fn(() => ({})),
  getSession: vi.fn(),
}));

vi.mock("@neon/auth", () => ({
  createInternalNeonAuth: mocks.createInternalNeonAuth,
}));
vi.mock("@neon/auth/vanilla", () => ({
  SupabaseAuthAdapter: mocks.adapter,
  BetterAuthVanillaAdapter: mocks.betterAuthAdapter,
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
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

  it("exposes email OTP verification through a separate Better Auth adapter", async () => {
    const otp = {
      verifyEmail: vi.fn().mockResolvedValue({ data: {}, error: null }),
      sendVerificationOtp: vi.fn().mockResolvedValue({ data: {}, error: null }),
    };
    mocks.createInternalNeonAuth
      .mockReturnValueOnce({ adapter: { getSession: mocks.getSession }, getJWTToken: vi.fn() })
      .mockReturnValueOnce({ adapter: { emailOtp: otp }, getJWTToken: vi.fn() });
    vi.stubEnv("NEXT_PUBLIC_NEON_AUTH_URL", "https://example.neonauth.aws.neon.tech/app/auth");

    const auth = await import("../neon-auth");
    expect(auth.neonAuthEmailOtp).not.toBeNull();
    await auth.neonAuthEmailOtp!.adapter.emailOtp.verifyEmail({ email: "person@example.com", otp: "123456" });
    await auth.neonAuthEmailOtp!.adapter.emailOtp.sendVerificationOtp({
      email: "person@example.com", type: "email-verification",
    });
    expect(otp.verifyEmail).toHaveBeenCalledWith({ email: "person@example.com", otp: "123456" });
    expect(otp.sendVerificationOtp).toHaveBeenCalledWith({
      email: "person@example.com", type: "email-verification",
    });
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

describe("Neon password reset helpers", () => {
  it("requests a reset link through the configured Better Auth endpoint", async () => {
    vi.stubEnv("NEXT_PUBLIC_NEON_AUTH_URL", "https://example.neonauth.aws.neon.tech/app/auth");
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    const auth = await import("../neon-auth");

    await expect(auth.requestNeonPasswordReset(
      "person@example.com",
      "https://example.com/app/reset-password/",
    )).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledWith(
      "https://example.neonauth.aws.neon.tech/app/auth/request-password-reset",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "person@example.com",
          redirectTo: "https://example.com/app/reset-password/",
        }),
      }),
    );
  });

  it("does not expose provider response details when a reset request fails", async () => {
    vi.stubEnv("NEXT_PUBLIC_NEON_AUTH_URL", "https://example.neonauth.aws.neon.tech/app/auth");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500 }));
    const auth = await import("../neon-auth");

    await expect(auth.requestNeonPasswordReset(
      "person@example.com",
      "https://example.com/reset-password/",
    )).rejects.toThrow("Password reset request could not be processed");
  });

  it("completes a reset using the one-time token and new password", async () => {
    vi.stubEnv("NEXT_PUBLIC_NEON_AUTH_URL", "https://example.neonauth.aws.neon.tech/app/auth");
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    const auth = await import("../neon-auth");

    await expect(auth.completeNeonPasswordReset("one-time-token", "new-password-123")).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledWith(
      "https://example.neonauth.aws.neon.tech/app/auth/reset-password",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "one-time-token", newPassword: "new-password-123" }),
      }),
    );
  });

  it("returns a generic error for an invalid or expired reset token", async () => {
    vi.stubEnv("NEXT_PUBLIC_NEON_AUTH_URL", "https://example.neonauth.aws.neon.tech/app/auth");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 400 }));
    const auth = await import("../neon-auth");

    await expect(auth.completeNeonPasswordReset("expired-token", "new-password-123"))
      .rejects.toThrow("Reset link is invalid, expired, or could not be used");
  });

  it("fails closed when reset helpers are called without Neon Auth configuration", async () => {
    vi.stubEnv("NEXT_PUBLIC_NEON_AUTH_URL", "");
    const auth = await import("../neon-auth");

    await expect(auth.requestNeonPasswordReset("person@example.com", "https://example.com/reset/"))
      .rejects.toThrow("Neon Auth is not configured");
    await expect(auth.completeNeonPasswordReset("token", "new-password-123"))
      .rejects.toThrow("Neon Auth is not configured");
  });
});
