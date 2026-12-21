import { describe, expect, it, vi } from "vitest";
import { createRateLimiter, RATE_LIMIT_POLICIES } from "./rate-limit.mjs";

const userA = "123e4567-e89b-42d3-a456-426614174000";
const userB = "123e4567-e89b-42d3-a456-426614174001";

function response(result, ok = true) {
  return { ok, json: async () => ({ result }) };
}

describe("createRateLimiter", () => {
  it("fails closed when runtime credentials are missing", async () => {
    const limiter = createRateLimiter({ url: "", token: "", fetchImpl: vi.fn() });
    await expect(limiter({
      userId: userA,
      ...RATE_LIMIT_POLICIES.profileRead,
    })).resolves.toEqual({ status: "unavailable" });
  });

  it("uses one atomic EVAL request and scopes the key to endpoint and authenticated user", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response([2, 45_000]));
    const limiter = createRateLimiter({
      url: "https://redis.example/",
      token: "test-token",
      fetchImpl,
    });

    await expect(limiter({
      userId: userA,
      ...RATE_LIMIT_POLICIES.profileRead,
    })).resolves.toEqual({
      status: "ok",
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
      fetchImpl: vi.fn().mockResolvedValue(response([4, 1_200])),
    });

    await expect(limiter({
      userId: userA,
      ...RATE_LIMIT_POLICIES.roleRequest,
    })).resolves.toMatchObject({
      status: "ok",
      allowed: false,
      limit: 3,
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
      limiter({ userId: userA, ...RATE_LIMIT_POLICIES.profileRead }),
      limiter({ userId: userB, ...RATE_LIMIT_POLICIES.profileRead }),
      limiter({ userId: userA, ...RATE_LIMIT_POLICIES.profileWrite }),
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
      await expect(limiter({
        userId: userA,
        ...RATE_LIMIT_POLICIES.profileWrite,
      })).resolves.toEqual({ status: "unavailable" });
    }
  });

  it("rejects invalid identifiers and policy values without calling Redis", async () => {
    const fetchImpl = vi.fn();
    const limiter = createRateLimiter({
      url: "https://redis.example",
      token: "test-token",
      fetchImpl,
    });

    await expect(limiter({
      userId: "not-a-uuid",
      ...RATE_LIMIT_POLICIES.profileRead,
    })).resolves.toEqual({ status: "invalid" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("defines conservative endpoint-specific policies", () => {
    expect(RATE_LIMIT_POLICIES).toEqual({
      profileRead: { scope: "profile-read", limit: 60, windowMs: 60_000 },
      profileWrite: { scope: "profile-write", limit: 10, windowMs: 60_000 },
      roleRequest: { scope: "role-request", limit: 3, windowMs: 3_600_000 },
    });
  });
});
