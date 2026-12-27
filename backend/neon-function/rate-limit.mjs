const RATE_LIMIT_SCRIPT = [
  "local count = redis.call('INCR', KEYS[1])",
  "if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end",
  "local ttl = redis.call('PTTL', KEYS[1])",
  "return { count, ttl }",
].join("\n");

export const RATE_LIMIT_POLICIES = Object.freeze({
  profileRead: Object.freeze({ scope: "profile-read", limit: 60, windowMs: 60_000 }),
  profileWrite: Object.freeze({ scope: "profile-write", limit: 10, windowMs: 60_000 }),
  ownerBootstrap: Object.freeze({ scope: "owner-bootstrap", limit: 3, windowMs: 60_000 }),
});

const MAX_LOCAL_COUNTERS = 10_000;

function createLocalRateLimiter() {
  const counters = new Map();

  return async function limitLocally({ userId, scope, maxRequests, windowMs }) {
    const now = Date.now();
    const key = `${scope}:${userId.toLowerCase()}`;
    let entry = counters.get(key);

    if (!entry || entry.resetAt <= now) {
      if (counters.size >= MAX_LOCAL_COUNTERS) {
        for (const [counterKey, counter] of counters) {
          if (counter.resetAt <= now) counters.delete(counterKey);
        }
      }
      if (counters.size >= MAX_LOCAL_COUNTERS) return { status: "unavailable" };
      entry = { count: 0, resetAt: now + windowMs };
    }

    entry.count += 1;
    counters.set(key, entry);
    const ttlMs = Math.max(0, entry.resetAt - now);
    return {
      status: "ok",
      mode: "local",
      allowed: entry.count <= maxRequests,
      limit: maxRequests,
      remaining: Math.max(0, maxRequests - entry.count),
      retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)),
    };
  };
}

function isSecureRedisEndpoint(endpoint) {
  try {
    const parsed = new URL(endpoint);
    return parsed.protocol === "https:"
      && Boolean(parsed.hostname)
      && !parsed.username
      && !parsed.password
      && !parsed.search
      && !parsed.hash;
  } catch {
    return false;
  }
}

export function createRateLimiter({
  url = process.env.UPSTASH_REDIS_REST_URL,
  token = process.env.UPSTASH_REDIS_REST_TOKEN,
  fetchImpl = fetch,
  timeoutMs = 3000,
  allowLocalFallback = process.env.ALLOW_LOCAL_RATE_LIMIT_FALLBACK === "true",
} = {}) {
  const endpoint = typeof url === "string" ? url.trim().replace(/\/+$/, "") : "";
  const secret = typeof token === "string" ? token.trim() : "";
  // Never transmit the Redis bearer token over plaintext HTTP or to a URL
  // containing embedded credentials/query parameters.
  const configured = Boolean(endpoint && secret && isSecureRedisEndpoint(endpoint));
  const localLimiter = createLocalRateLimiter();

  return async function limit({ userId, scope, maxRequests, windowMs }) {
    if (typeof userId !== "string" || !/^[0-9a-f-]{36}$/i.test(userId)
      || typeof scope !== "string" || !/^[a-z0-9:_-]{1,64}$/.test(scope)
      || !Number.isSafeInteger(maxRequests) || maxRequests < 1
      || !Number.isSafeInteger(windowMs) || windowMs < 1) {
      return { status: "invalid" };
    }

    // Isolate-local counters are suitable only for explicitly opted-in local development.
    // They are not shared across Neon Function instances and must never silently protect production.
    if (!configured) {
      return allowLocalFallback
        ? localLimiter({ userId, scope, maxRequests, windowMs })
        : { status: "unavailable" };
    }

    const key = `smh:rl:v1:${scope}:${userId.toLowerCase()}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secret}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(["EVAL", RATE_LIMIT_SCRIPT, "1", key, String(windowMs)]),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Rate limit service unavailable");
      const payload = await response.json();
      const values = payload?.result;
      if (!Array.isArray(values) || values.length !== 2) {
        throw new Error("Invalid rate limit response");
      }
      const count = Number(values[0]);
      const ttlMs = Number(values[1]);
      if (!Number.isSafeInteger(count) || count < 1
        || !Number.isFinite(ttlMs) || ttlMs < 0) {
        throw new Error("Invalid rate limit counters");
      }
      return {
        status: "ok",
        mode: "shared",
        allowed: count <= maxRequests,
        limit: maxRequests,
        remaining: Math.max(0, maxRequests - count),
        retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)),
      };
    } catch {
      return { status: "unavailable" };
    } finally {
      clearTimeout(timeout);
    }
  };
}
