import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  role: "smh_api_runtime",
  authUser: null,
  rateResult: { status: "ok", allowed: true, limit: 60, remaining: 59, retryAfterSeconds: 1 },
  query: vi.fn(),
  clientQuery: vi.fn(),
  release: vi.fn(),
}));

vi.mock("pg", () => ({
  default: {
    Pool: class {
      query(...args) { return state.query(...args); }
      async connect() {
        return { query: (...args) => state.clientQuery(...args), release: state.release };
      }
    },
  },
}));
vi.mock("jose", () => ({ createRemoteJWKSet: vi.fn(() => ({})) }));
vi.mock("./auth-utils.mjs", () => ({
  createAuthenticator: vi.fn(() => async () => state.authUser),
}));
vi.mock("./rate-limit.mjs", () => ({
  RATE_LIMIT_POLICIES: {
    profileRead: { scope: "profile-read", limit: 60, windowMs: 60000 },
    profileWrite: { scope: "profile-write", limit: 10, windowMs: 60000 },
    roleRequest: { scope: "role-request", limit: 3, windowMs: 3600000 },
  },
  createRateLimiter: vi.fn(() => async () => state.rateResult),
}));

describe("Neon Function fetch integration", () => {
  let fetchHandler;

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    process.env.DATABASE_URL = "postgres://test.invalid/db";
    process.env.NEON_AUTH_BASE_URL = "https://auth.example.test/auth";
    process.env.NEON_AUTH_JWKS_URL = "https://auth.example.test/auth/.well-known/jwks.json";
    state.role = "smh_api_runtime";
    state.authUser = null;
    state.rateResult = { status: "ok", allowed: true, limit: 60, remaining: 59, retryAfterSeconds: 1 };
    state.query.mockImplementation(async (sql) => {
      if (sql.includes("current_user")) return { rows: [{ role: state.role }] };
      if (sql === "SELECT 1") return { rows: [{ "?column?": 1 }] };
      throw new Error("Unexpected pool query: " + sql);
    });
    state.clientQuery.mockImplementation(async (sql) => {
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
      if (sql.includes("INSERT INTO public.profiles")) return { rows: [{ user_id: "11111111-1111-4111-8111-111111111111", display_name: "Test", phone: null }], rowCount: 1 };
      if (sql.includes("ensure_customer_role")) return { rows: [] };
      if (sql.includes("SELECT role FROM public.user_roles")) return { rows: [{ role: "customer" }] };
      if (sql.includes("FROM public.role_requests")) return { rows: [] };
      throw new Error("Unexpected client query: " + sql);
    });
    fetchHandler = (await import("./index.mjs")).default.fetch;
  });

  afterEach(() => {
    delete process.env.DATABASE_URL;
    delete process.env.NEON_AUTH_BASE_URL;
    delete process.env.NEON_AUTH_JWKS_URL;
  });

  it("answers allowed CORS preflight without opening a database session", async () => {
    const response = await fetchHandler(new Request("https://api.example.test/v1/me", {
      method: "OPTIONS", headers: { Origin: "https://sangfa727-sketch.github.io" },
    }));
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("https://sangfa727-sketch.github.io");
    expect(state.query).not.toHaveBeenCalled();
  });

  it("rejects disallowed preflight origins", async () => {
    const response = await fetchHandler(new Request("https://api.example.test/v1/me", {
      method: "OPTIONS", headers: { Origin: "https://attacker.example" },
    }));
    expect(response.status).toBe(403);
    expect(state.query).not.toHaveBeenCalled();
  });

  it("rejects a disallowed request origin before runtime identity lookup", async () => {
    const response = await fetchHandler(new Request("https://api.example.test/health", {
      headers: { Origin: "https://attacker.example" },
    }));
    expect(response.status).toBe(403);
    expect(state.query).not.toHaveBeenCalled();
  });

  it("requires the restricted runtime database identity", async () => {
    state.role = "shwe_mong_hsat_app";
    const response = await fetchHandler(new Request("https://api.example.test/health"));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: "Service unavailable" });
  });

  it("serves health only after runtime identity verification", async () => {
    const response = await fetchHandler(new Request("https://api.example.test/health"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, database: "connected" });
    expect(state.query).toHaveBeenCalledWith("SELECT current_user AS role");
    expect(state.query).toHaveBeenCalledWith("SELECT 1");
  });

  it("returns 401 for protected routes without an authenticated user", async () => {
    const response = await fetchHandler(new Request("https://api.example.test/v1/me"));
    expect(response.status).toBe(401);
    expect((await response.json()).error).toBe("Unauthorized");
  });

  it("returns 404 for unknown route/method combinations", async () => {
    const response = await fetchHandler(new Request("https://api.example.test/v1/me", { method: "DELETE" }));
    expect(response.status).toBe(404);
  });

  it("returns no-store and request correlation headers on JSON responses", async () => {
    const response = await fetchHandler(new Request("https://api.example.test/missing"));
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-request-id")).toBeTruthy();
  });

  it("fails closed when the shared rate limiter is unavailable", async () => {
    state.authUser = { id: "11111111-1111-4111-8111-111111111111", name: "Test" };
    state.rateResult = { status: "unavailable" };
    const response = await fetchHandler(new Request("https://api.example.test/v1/me"));
    expect(response.status).toBe(503);
  });

  it("returns profile data through a committed transaction for an authenticated user", async () => {
    state.authUser = { id: "11111111-1111-4111-8111-111111111111", name: "Test" };
    const response = await fetchHandler(new Request("https://api.example.test/v1/me"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ roles: ["customer"], user: { display_name: "Test" } });
    expect(state.clientQuery).toHaveBeenCalledWith("BEGIN");
    expect(state.clientQuery).toHaveBeenCalledWith("COMMIT");
    expect(state.release).toHaveBeenCalledOnce();
  });
});
