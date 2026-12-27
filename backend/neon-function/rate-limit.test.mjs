import { describe, expect, it, vi } from "vitest";
import { createRateLimiter, RATE_LIMIT_POLICIES } from "./rate-limit.mjs";

const userA = "123e4567-e89b-42d3-a456-426614174000";
const userB = "123e4567-e89b-42d3-a456-426614174001";

function response(result, ok = true) {
  return { ok, json: async () => ({ result }) };
}

function request(userId, policy) {
  return { userId, maxRequests: policy.limit, windowMs: policy.windowMs, scope: policy.scope };
}

describe("createRateLimiter", () => {
  it("fails closed when shared-service credentials are absent by default", async () => {
    const fetchImpl = vi.fn();
    const limiter = createRateLimiter({ url: "", token: "", fetchImpl });

    await expect(limiter(request(userA, RATE_LIMIT_POLICIES.profileWrite))).resolves.toEqual({ status: "unavailable" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    "http://redis.example",
    "https://user:password@redis.example",
    "https://redis.example?token=leak",
    "https://redis.example#fragment",
    "not-a-url",
  ])("fails closed for an unsafe Redis endpoint: %s", async (url) => {
    const fetchImpl = vi.fn();
    const limiter = createRateLimiter({ url, token: "secret-token", fetchImpl });

    await expect(limiter(request(userA, RATE_LIMIT_POLICIES.profileWrite)))
      .resolves.toEqual({ status: "unavailable" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("allows bounded isolate-local fallback only when explicitly opted in", async () => {
    const fetchImpl = vi.fn();
    const limiter = createRateLimiter({
      url: "",
      token: "",
      fetchImpl,
      allowLocalFallback: true,
    });

    await expect(limiter(request(userA, RATE_LIMIT_POLICIES.profileWrite))).resolves.toMatchObject({
      status: "ok",
      mode: "local",
      allowed: true,
      limit: 10,
      remaining: 9,
    });
    await limiter(request(userA, RATE_LIMIT_POLICIES.profileWrite));
    await expect(limiter(request(userA, RATE_LIMIT_POLICIES.profileWrite))).resolves.toMatchObject({
      status: "ok",
      mode: "local",
      allowed: true,
      remaining: 7,
    });
    for (let i = 0; i < 7; i += 1) {
      await limiter(request(userA, RATE_LIMIT_POLICIES.profileWrite));
    }
    await expect(limiter(request(userA, RATE_LIMIT_POLICIES.profileWrite))).resolves.toMatchObject({
      status: "ok", mode: "local", allowed: false, remaining: 0,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("isolates opted-in local counters by authenticated user and endpoint scope", async () => {
    const limiter = createRateLimiter({ url: "", token: "", allowLocalFallback: true });

    await limiter(request(userA, RATE_LIMIT_POLICIES.profileWrite));
    await expect(limiter(request(userB, RATE_LIMIT_POLICIES.profileWrite))).resolves.toMatchObject({
      status: "ok",
      mode: "local",
      allowed: true,
      remaining: 9,
    });
    await expect(limiter(request(userA, RATE_LIMIT_POLICIES.profileWrite))).resolves.toMatchObject({
      status: "ok",
      mode: "local",
      allowed: true,
      remaining: 8,
    });
  });

  it("uses one atomic EVAL request and scopes the key to endpoint and authenticated user", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response([2, 45_000]));
    const limiter = createRateLimiter({
      url: "https://redis.example/",
      token: "test-token",
      fetchImpl,
    });

    await expect(limiter(request(userA, RATE_LIMIT_POLICIES.profileRead))).resolves.toEqual({
      status: "ok",
      mode: "shared",
      allowed: true,
      limit: 60,
      remaining: 58,
      retryAfterSeconds: 45,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://redis.example");
    expect(options.method).toBe("POST");
    expect(options.headers.Authorization).toBe("Bearer test-token");
    const command = JSON.parse(options.body);
    expect(command[0]).toBe("EVAL");
    expect(command[2]).toBe("1");
    expect(command[3]).toBe(`smh:rl:v1:profile-read:${userA}`);
    expect(command[4]).toBe("60000");
  });

  it("denies requests above the configured limit and supplies a retry delay", async () => {
    const limiter = createRateLimiter({
      url: "https://redis.example",
      token: "test-token",
      fetchImpl: vi.fn().mockResolvedValue(response([11, 1_200])),
    });

    await expect(limiter(request(userA, RATE_LIMIT_POLICIES.profileWrite))).resolves.toMatchObject({
      status: "ok",
      mode: "shared",
      allowed: false,
      limit: 10,
      remaining: 0,
      retryAfterSeconds: 2,
    });
  });

  it("isolates users and endpoint scopes", async () => {
    const keys = [];
    const fetchImpl = vi.fn(async (_url, options) => {
      keys.push(JSON.parse(options.body)[3]);
      return response([1, 60_000]);
    });
    const limiter = createRateLimiter({
      url: "https://redis.example",
      token: "test-token",
      fetchImpl,
    });

    await Promise.all([
      limiter(request(userA, RATE_LIMIT_POLICIES.profileRead)),
      limiter(request(userB, RATE_LIMIT_POLICIES.profileRead)),
      limiter(request(userA, RATE_LIMIT_POLICIES.profileWrite)),
    ]);

    expect(new Set(keys).size).toBe(3);
  });

  it("fails closed on Redis HTTP errors, timeouts, and malformed responses", async () => {
    const httpFailure = createRateLimiter({
      url: "https://redis.example",
      token: "test-token",
      fetchImpl: vi.fn().mockResolvedValue(response(null, false)),
    });
    const malformed = createRateLimiter({
      url: "https://redis.example",
      token: "test-token",
      fetchImpl: vi.fn().mockResolvedValue(response([NaN, -1])),
    });
    const networkFailure = createRateLimiter({
      url: "https://redis.example",
      token: "test-token",
      fetchImpl: vi.fn().mockRejectedValue(new Error("network down")),
    });

    for (const limiter of [httpFailure, malformed, networkFailure]) {
      await expect(limiter(request(userA, RATE_LIMIT_POLICIES.profileWrite))).resolves.toEqual({ status: "unavailable" });
    }
  });

  it("rejects invalid identifiers and policy values without calling Redis", async () => {
    const fetchImpl = vi.fn();
    const limiter = createRateLimiter({
      url: "https://redis.example",
      token: "test-token",
      fetchImpl,
    });

    await expect(limiter(request("not-a-uuid", RATE_LIMIT_POLICIES.profileRead))).resolves.toEqual({ status: "invalid" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("defines conservative endpoint-specific policies", () => {
    expect(RATE_LIMIT_POLICIES).toEqual({
      profileRead: { scope: "profile-read", limit: 60, windowMs: 60_000 },
      profileWrite: { scope: "profile-write", limit: 10, windowMs: 60_000 },
      ownerBootstrap: { scope: "owner-bootstrap", limit: 3, windowMs: 60_000 },
    });
  });
});
