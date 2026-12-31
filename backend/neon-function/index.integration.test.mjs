import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  role: "smh_api_runtime",
  authUser: null,
  rateResult: { status: "ok", allowed: true, limit: 60, remaining: 59, retryAfterSeconds: 1 },
  query: vi.fn(),
  ownerCommandQuery: vi.fn(),
  clientQuery: vi.fn(),
  release: vi.fn(),
  failProfileUpdate: false,
  profileExists: true,
  activeRole: "customer",
  appOwner: false,
  designatedOwner: false,
  ownerBootstrapResult: { status: "created" },
  shops: [{ id: "33333333-3333-4333-8333-333333333333", name: "Test Shop", approval_status: "approved", is_suspended: false }],
  rider: { id: "44444444-4444-4444-8444-444444444444", name: "Test Rider", phone: "09123456789", is_active: true, is_online: true },
  bootstrapStatus: "created",
  signedClaims: null,
}));

vi.mock("pg", () => ({
  default: {
    Pool: class {
      constructor({ connectionString }) { this.isOwnerCommand = connectionString === process.env.OWNER_COMMAND_DATABASE_URL; }
      query(...args) { return this.isOwnerCommand ? state.ownerCommandQuery(...args) : state.query(...args); }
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
vi.mock("./customer-bootstrap-signer.mjs", () => ({
  createCustomerBootstrapSignerFromEnv: vi.fn(({ issuer, audience }) => {
    if (!process.env.CUSTOMER_BOOTSTRAP_KEY_ID || !process.env.CUSTOMER_BOOTSTRAP_HMAC_KEY) {
      throw new Error("Missing bootstrap signing configuration");
    }
    if (issuer !== "https://auth.example.test" || audience !== issuer) {
      throw new Error("Unexpected bootstrap issuer or audience");
    }
    return ({ subject, jwtExpiresAt }) => {
      state.signedClaims = { subject, jwtExpiresAt };
      return "signed-bootstrap-token";
    };
  }),
}));
vi.mock("./rate-limit.mjs", () => ({
  RATE_LIMIT_POLICIES: {
    profileRead: { scope: "profile-read", limit: 60, windowMs: 60000 },
    profileWrite: { scope: "profile-write", limit: 10, windowMs: 60000 },
    ownerBootstrap: { scope: "owner-bootstrap", limit: 3, windowMs: 60000 },
  },
  createRateLimiter: vi.fn(() => async () => state.rateResult),
}));

describe("Neon Function fetch integration", () => {
  let fetchHandler;

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    process.env.DATABASE_URL = "postgres://test.invalid/db";
    process.env.OWNER_COMMAND_DATABASE_URL = "postgres://owner-command.test/db";
    process.env.NEON_AUTH_BASE_URL = "https://auth.example.test/auth";
    process.env.NEON_AUTH_JWKS_URL = "https://auth.example.test/auth/.well-known/jwks.json";
    process.env.CUSTOMER_BOOTSTRAP_KEY_ID = "bootstrap_test";
    process.env.CUSTOMER_BOOTSTRAP_HMAC_KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
    process.env.APP_ENV = "production";
    state.role = "smh_api_runtime";
    state.authUser = null;
    state.rateResult = { status: "ok", allowed: true, limit: 60, remaining: 59, retryAfterSeconds: 1 };
    state.failProfileUpdate = false;
    state.profileExists = true;
    state.activeRole = "customer";
    state.appOwner = false;
    state.designatedOwner = false;
    state.ownerBootstrapResult = { status: "created" };
    state.shops = [{ id: "33333333-3333-4333-8333-333333333333", name: "Test Shop", approval_status: "approved", is_suspended: false }];
    state.rider = { id: "44444444-4444-4444-8444-444444444444", name: "Test Rider", phone: "09123456789", is_active: true, is_online: true };
    state.bootstrapStatus = "created";
    state.signedClaims = null;
    state.ownerCommandQuery.mockImplementation(async (sql) => {
      if (sql.includes("current_user AS current_user")) return { rows: [{
        current_user: "smh_owner_command", session_user: "smh_owner_command",
        can_appoint: true, can_revoke: true, can_bootstrap: true,
        no_protected_table_writes: true,
        no_public_schema_create: true, no_private_schema_create: true,
        is_runtime_member: false, is_definer_member: false,
        is_bootstrap_owner_member: false, is_migration_owner_member: false,
      }] };
      throw new Error("Unexpected Owner command pool query: " + sql);
    });
    state.query.mockImplementation(async (sql) => {
      if (sql.includes("current_user AS current_user")) {
        return {
          rows: [{
            current_user: state.role,
            session_user: state.role,
            database_name: "shwe_mong_hsat_test",
            can_bootstrap_owner: true,
            can_update_user_role: false,
            can_update_order_total: false,
            can_update_order_customer: false,
            can_update_rider_status: false,
          }],
        };
      }
      if (sql === "SELECT 1") return { rows: [{ "?column?": 1 }] };
      throw new Error("Unexpected pool query: " + sql);
    });
    state.clientQuery.mockImplementation(async (sql, args) => {
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
      if (sql.includes("set_config('request.jwt.claims'")) return { rows: [] };
      if (sql.includes("private.bootstrap_primary_owner")) return { rows: [{ result: state.ownerBootstrapResult }] };
      if (sql.includes('FROM neon_auth."user" WHERE id')) return { rows: [{ designated_owner: state.designatedOwner }] };
      if (sql.includes("pg_advisory_xact_lock")) return { rows: [] };
      if (sql.includes("INSERT INTO public.profiles")) return { rows: [{ user_id: "11111111-1111-4111-8111-111111111111", display_name: "Test", phone: null }], rowCount: 1 };
      if (sql.includes("FROM public.profiles WHERE user_id")) return {
        rows: state.profileExists ? [{ user_id: "11111111-1111-4111-8111-111111111111", display_name: "Provisioned", phone: null }] : [],
        rowCount: state.profileExists ? 1 : 0,
      };
      if (sql.includes("UPDATE public.profiles")) {
        if (state.failProfileUpdate) throw new Error("simulated database failure");
        return { rows: [{ user_id: "11111111-1111-4111-8111-111111111111", display_name: "Updated", phone: "09123456789" }], rowCount: 1 };
      }
      if (sql.includes("private.bootstrap_customer_from_signed_token")) {
        if (args?.[0] !== "signed-bootstrap-token") throw new Error("Unsigned bootstrap call");
        return { rows: [{ status: state.bootstrapStatus }] };
      }
      if (sql.includes("FROM public.shops WHERE owner_user_id")) return { rows: state.shops };
      if (sql.includes("FROM public.riders WHERE user_id")) return { rows: state.rider ? [state.rider] : [], rowCount: state.rider ? 1 : 0 };
      if (sql.includes("SELECT user_id FROM public.app_owner_authorities")) return { rows: state.appOwner ? [{ user_id: state.authUser.id }] : [], rowCount: state.appOwner ? 1 : 0 };
      if (sql.includes("SELECT role FROM public.user_roles")) {
        const roles = (Array.isArray(state.activeRole) ? state.activeRole : state.activeRole ? [state.activeRole] : []).map((role) => ({ role }));
        return { rows: roles, rowCount: roles.length };
      }
      throw new Error("Unexpected client query: " + sql);
    });
    fetchHandler = (await import("./index.mjs")).default.fetch;
  });

  afterEach(() => {
    delete process.env.DATABASE_URL;
    delete process.env.OWNER_COMMAND_DATABASE_URL;
    delete process.env.CUSTOMER_BOOTSTRAP_KEY_ID;
    delete process.env.CUSTOMER_BOOTSTRAP_HMAC_KEY;
    delete process.env.NEON_AUTH_BASE_URL;
    delete process.env.NEON_AUTH_JWKS_URL;
    delete process.env.APP_ENV;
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

  it("blocks localhost origins when APP_ENV is production or unset", async () => {
    const response = await fetchHandler(new Request("https://api.example.test/v1/me", {
      method: "OPTIONS", headers: { Origin: "http://localhost:3000" },
    }));
    expect(response.status).toBe(403);
    expect(state.query).not.toHaveBeenCalled();
  });

  it("allows localhost origins only when APP_ENV explicitly enables Development", async () => {
    process.env.APP_ENV = "development";
    vi.resetModules();
    fetchHandler = (await import("./index.mjs")).default.fetch;
    const response = await fetchHandler(new Request("https://api.example.test/v1/me", {
      method: "OPTIONS", headers: { Origin: "http://localhost:5173" },
    }));
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
    expect(state.query).not.toHaveBeenCalled();
  });

  it("allows the Android WebView secure origin only in Development", async () => {
    process.env.APP_ENV = "development";
    vi.resetModules();
    fetchHandler = (await import("./index.mjs")).default.fetch;
    const response = await fetchHandler(new Request("https://api.example.test/v1/me", {
      method: "OPTIONS", headers: { Origin: "https://localhost" },
    }));
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("https://localhost");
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
    expect(state.query).toHaveBeenCalledWith(expect.stringContaining("session_user AS session_user"));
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
    state.authUser = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Test",
      jwtClaims: {
        sub: "11111111-1111-4111-8111-111111111111",
        iss: "https://auth.example.test",
        aud: "https://auth.example.test",
        exp: 4102444800,
      },
    };
    state.rateResult = { status: "unavailable" };
    const response = await fetchHandler(new Request("https://api.example.test/v1/me"));
    expect(response.status).toBe(503);
  });

  it("fails closed when bootstrap signing configuration is missing", async () => {
    state.authUser = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Test",
      jwtClaims: { sub: "11111111-1111-4111-8111-111111111111", iss: "https://auth.example.test", aud: "https://auth.example.test", exp: 4102444800 },
    };
    delete process.env.CUSTOMER_BOOTSTRAP_HMAC_KEY;
    const response = await fetchHandler(new Request("https://api.example.test/v1/me"));
    expect(response.status).toBe(503);
    expect(state.clientQuery).not.toHaveBeenCalled();
  });

  it("requires authentication before App Owner bootstrap", async () => {
    const response = await fetchHandler(new Request("https://api.example.test/v1/owner/bootstrap", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Owner" }),
    }));
    expect(response.status).toBe(401);
  });

  it("bootstraps the designated Owner through one authenticated transaction", async () => {
    state.authUser = {
      id: "11111111-1111-4111-8111-111111111111", name: "Owner",
      jwtClaims: { sub: "11111111-1111-4111-8111-111111111111", iss: "https://auth.example.test", aud: "https://auth.example.test", exp: 4102444800 },
    };
    const response = await fetchHandler(new Request("https://api.example.test/v1/owner/bootstrap", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Owner", phone: "09123456789" }),
    }));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ owner: true, created: true });
    const call = state.clientQuery.mock.calls.find(([sql]) => sql.includes("private.bootstrap_primary_owner"));
    expect(call[1]).toEqual(["11111111-1111-4111-8111-111111111111", "Owner", "09123456789"]);
    expect(state.clientQuery).toHaveBeenCalledWith("COMMIT");
    expect(state.release).toHaveBeenCalledOnce();
  });

  it("rejects unverified, ineligible, duplicate, and role-conflict Owner bootstrap results", async () => {
    state.authUser = {
      id: "11111111-1111-4111-8111-111111111111", name: "Owner",
      jwtClaims: { sub: "11111111-1111-4111-8111-111111111111", iss: "https://auth.example.test", aud: "https://auth.example.test", exp: 4102444800 },
    };
    for (const [result, status] of [
      [{ status: "email_not_verified" }, 403],
      [{ status: "wrong_identity" }, 403],
      [{ status: "owner_already_claimed" }, 409],
      [{ status: "role_conflict" }, 409],
    ]) {
      state.ownerBootstrapResult = result;
      const response = await fetchHandler(new Request("https://api.example.test/v1/owner/bootstrap", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Owner" }),
      }));
      expect(response.status).toBe(status);
    }
  });

  it("never silently creates a Customer role for the designated Owner email", async () => {
    state.authUser = {
      id: "11111111-1111-4111-8111-111111111111", name: "Owner",
      jwtClaims: { sub: "11111111-1111-4111-8111-111111111111", iss: "https://auth.example.test", aud: "https://auth.example.test", exp: 4102444800 },
    };
    state.designatedOwner = true;
    const response = await fetchHandler(new Request("https://api.example.test/v1/me?context=customer"));
    expect(response.status).toBe(403);
    expect(state.clientQuery.mock.calls.some(([sql]) => sql.includes("INSERT INTO public.profiles"))).toBe(false);
    expect(state.clientQuery.mock.calls.some(([sql]) => sql.includes("private.bootstrap_customer_from_signed_token"))).toBe(false);
  });

  it("returns profile data through a committed transaction for an authenticated user", async () => {
    state.authUser = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Test",
      jwtClaims: {
        sub: "11111111-1111-4111-8111-111111111111",
        iss: "https://auth.example.test",
        aud: "https://auth.example.test",
        exp: 4102444800,
      },
    };
    const response = await fetchHandler(new Request("https://api.example.test/v1/me"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ roles: ["customer"], user: { display_name: "Test" } });
    expect(body).not.toHaveProperty("roleRequest");
    expect(state.clientQuery).toHaveBeenCalledWith("BEGIN");
    expect(state.clientQuery).toHaveBeenCalledWith("COMMIT");
    expect(state.clientQuery.mock.calls.some(([sql]) => sql.includes("ensure_customer_role"))).toBe(false);
    const signedCall = state.clientQuery.mock.calls.find(([sql]) => sql.includes("private.bootstrap_customer_from_signed_token"));
    expect(signedCall[1]).toEqual(["signed-bootstrap-token"]);
    expect(state.signedClaims).toEqual({ subject: "11111111-1111-4111-8111-111111111111", jwtExpiresAt: 4102444800 });
    expect(state.release).toHaveBeenCalledOnce();
  });

  it("fails closed for invalid or replayed signed bootstrap tokens", async () => {
    state.authUser = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Test",
      jwtClaims: { sub: "11111111-1111-4111-8111-111111111111", iss: "https://auth.example.test", aud: "https://auth.example.test", exp: 4102444800 },
    };
    state.bootstrapStatus = "invalid_or_replayed";
    const response = await fetchHandler(new Request("https://api.example.test/v1/me"));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "Account is not provisioned for this app" });
    expect(state.clientQuery.mock.calls.some(([sql]) => sql.includes("SELECT role FROM public.user_roles"))).toBe(false);
    expect(state.clientQuery).toHaveBeenCalledWith("ROLLBACK");
    expect(state.clientQuery).not.toHaveBeenCalledWith("COMMIT");
  });

  it("does not disclose a privileged role on a bootstrap role conflict", async () => {
    state.authUser = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Test",
      jwtClaims: { sub: "11111111-1111-4111-8111-111111111111", iss: "https://auth.example.test", aud: "https://auth.example.test", exp: 4102444800 },
    };
    state.bootstrapStatus = "role_conflict";
    state.activeRole = "shop_owner";
    const response = await fetchHandler(new Request("https://api.example.test/v1/me"));
    const body = await response.text();
    expect(response.status).toBe(403);
    expect(body).not.toContain("shop_owner");
    expect(body).not.toContain("rider");
    expect(state.clientQuery).toHaveBeenCalledWith("COMMIT");
    expect(state.clientQuery).not.toHaveBeenCalledWith("ROLLBACK");
    expect(state.clientQuery.mock.calls.some(([sql]) => sql.includes("SELECT role FROM public.user_roles"))).toBe(false);
  });

  it("does not create a Customer role or profile from the Shop Owner app context", async () => {
    state.authUser = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "New OAuth identity",
      jwtClaims: {
        sub: "11111111-1111-4111-8111-111111111111",
        iss: "https://auth.example.test",
        aud: "https://auth.example.test",
        exp: 4102444800,
      },
    };
    state.profileExists = false;
    state.activeRole = null;
    const response = await fetchHandler(new Request("https://api.example.test/v1/me?context=shop_owner"));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "Account is not provisioned for this app" });
    expect(state.clientQuery.mock.calls.some(([sql]) => sql.includes("INSERT INTO public.profiles"))).toBe(false);
    expect(state.clientQuery.mock.calls.some(([sql]) => sql.includes("ensure_customer_role"))).toBe(false);
    expect(state.clientQuery).toHaveBeenCalledWith("COMMIT");
    expect(state.release).toHaveBeenCalledOnce();
  });

  it("allows only an existing exact Rider role in the Rider app context", async () => {
    state.authUser = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Provisioned Rider",
      jwtClaims: {
        sub: "11111111-1111-4111-8111-111111111111",
        iss: "https://auth.example.test",
        aud: "https://auth.example.test",
        exp: 4102444800,
      },
    };
    state.activeRole = "rider";
    const response = await fetchHandler(new Request("https://api.example.test/v1/me?context=rider"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ roles: ["rider"], user: { display_name: "Provisioned" } });
    expect(state.clientQuery.mock.calls.some(([sql]) => sql.includes("ensure_customer_role"))).toBe(false);
    expect(state.clientQuery).toHaveBeenCalledWith("COMMIT");
  });

  it("routes bounded binary category image requests through the Admin handler", async () => {
    state.authUser = {
      id: "11111111-1111-4111-8111-111111111111", name: "Admin",
      jwtClaims: { sub: "11111111-1111-4111-8111-111111111111", iss: "https://auth.example.test", aud: "https://auth.example.test", exp: 4102444800 },
    };
    state.activeRole = "admin";
    const invalidImage = new Uint8Array(16).fill(0);
    const response = await fetchHandler(new Request("https://api.example.test/v1/admin/categories/images", {
      method: "PUT",
      headers: { "content-type": "image/jpeg" },
      body: invalidImage,
    }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "Unsupported or invalid image" });
    expect(state.clientQuery).toHaveBeenCalledWith("BEGIN");
    expect(state.clientQuery).toHaveBeenCalledWith("COMMIT");
    expect(state.release).toHaveBeenCalledOnce();
  });

  it("rejects oversized category image bodies before entering the Admin handler", async () => {
    state.authUser = {
      id: "11111111-1111-4111-8111-111111111111", name: "Admin",
      jwtClaims: { sub: "11111111-1111-4111-8111-111111111111", iss: "https://auth.example.test", aud: "https://auth.example.test", exp: 4102444800 },
    };
    const response = await fetchHandler(new Request("https://api.example.test/v1/admin/categories/images", {
      method: "PUT",
      headers: { "content-type": "image/jpeg" },
      body: new Uint8Array(5 * 1024 * 1024 + 1),
    }));
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: "Image is too large" });
    expect(state.clientQuery).not.toHaveBeenCalled();
  });

  it("returns Admin identity only for an exact provisioned Admin role", async () => {
    state.authUser = { id: "11111111-1111-4111-8111-111111111111", name: "Admin", jwtClaims: { sub: "11111111-1111-4111-8111-111111111111", iss: "https://auth.example.test", aud: "https://auth.example.test", exp: 4102444800 } };
    state.activeRole = "admin";
    const response = await fetchHandler(new Request("https://api.example.test/v1/me?context=admin"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ roles: ["admin"], resources: {}, authorities: { appOwner: false } });
  });

  it("returns App Owner authority separately from the single Admin app role", async () => {
    state.authUser = { id: "11111111-1111-4111-8111-111111111111", name: "Owner", jwtClaims: { sub: "11111111-1111-4111-8111-111111111111", iss: "https://auth.example.test", aud: "https://auth.example.test", exp: 4102444800 } };
    state.activeRole = "admin";
    state.appOwner = true;
    const response = await fetchHandler(new Request("https://api.example.test/v1/me?context=admin"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ roles: ["admin"], authorities: { appOwner: true } });
    expect(state.clientQuery).toHaveBeenCalledWith(
      "SELECT user_id FROM public.app_owner_authorities WHERE user_id = $1::uuid",
      ["11111111-1111-4111-8111-111111111111"],
    );
  });

  it("returns only shops owned by the verified Shop Owner subject", async () => {
    state.authUser = { id: "11111111-1111-4111-8111-111111111111", name: "Owner", jwtClaims: { sub: "11111111-1111-4111-8111-111111111111", iss: "https://auth.example.test", aud: "https://auth.example.test", exp: 4102444800 } };
    state.activeRole = "shop_owner";
    const response = await fetchHandler(new Request("https://api.example.test/v1/me?context=shop_owner&owner_user_id=22222222-2222-4222-8222-222222222222"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ roles: ["shop_owner"], resources: { shops: [{ id: "33333333-3333-4333-8333-333333333333", name: "Test Shop" }] } });
    const query = state.clientQuery.mock.calls.find(([sql]) => sql.includes("FROM public.shops WHERE owner_user_id"));
    expect(query[1]).toEqual(["11111111-1111-4111-8111-111111111111"]);
  });

  it("returns Rider resource bound to the verified Rider subject", async () => {
    state.authUser = { id: "11111111-1111-4111-8111-111111111111", name: "Rider", jwtClaims: { sub: "11111111-1111-4111-8111-111111111111", iss: "https://auth.example.test", aud: "https://auth.example.test", exp: 4102444800 } };
    state.activeRole = "rider";
    const response = await fetchHandler(new Request("https://api.example.test/v1/me?context=rider&rider_id=22222222-2222-4222-8222-222222222222"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ roles: ["rider"], resources: { rider: { id: "44444444-4444-4444-8444-444444444444", is_active: true } } });
    const query = state.clientQuery.mock.calls.find(([sql]) => sql.includes("FROM public.riders WHERE user_id"));
    expect(query[1]).toEqual(["11111111-1111-4111-8111-111111111111"]);
  });

  it("fails closed when a Rider role has no provisioned rider resource", async () => {
    state.authUser = { id: "11111111-1111-4111-8111-111111111111", name: "Rider", jwtClaims: { sub: "11111111-1111-4111-8111-111111111111", iss: "https://auth.example.test", aud: "https://auth.example.test", exp: 4102444800 } };
    state.activeRole = "rider";
    state.rider = null;
    const response = await fetchHandler(new Request("https://api.example.test/v1/me?context=rider"));
    expect(response.status).toBe(403);
  });

  it("rejects multiple active roles for every privileged context", async () => {
    state.authUser = { id: "11111111-1111-4111-8111-111111111111", name: "Mixed", jwtClaims: { sub: "11111111-1111-4111-8111-111111111111", iss: "https://auth.example.test", aud: "https://auth.example.test", exp: 4102444800 } };
    state.activeRole = ["admin", "customer"];
    const response = await fetchHandler(new Request("https://api.example.test/v1/me?context=admin"));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "Account is not provisioned for this app" });
  });

  it("rejects unknown profile app contexts", async () => {
    state.authUser = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Test",
      jwtClaims: {
        sub: "11111111-1111-4111-8111-111111111111",
        iss: "https://auth.example.test",
        aud: "https://auth.example.test",
        exp: 4102444800,
      },
    };
    const response = await fetchHandler(new Request("https://api.example.test/v1/me?context=super_admin"));
    expect(response.status).toBe(400);
    expect(state.clientQuery).not.toHaveBeenCalled();
  });

  it("returns 429 with Retry-After when the authenticated user exceeds the limit", async () => {
    state.authUser = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Test",
      jwtClaims: {
        sub: "11111111-1111-4111-8111-111111111111",
        iss: "https://auth.example.test",
        aud: "https://auth.example.test",
        exp: 4102444800,
      },
    };
    state.rateResult = { status: "ok", allowed: false, limit: 60, remaining: 0, retryAfterSeconds: 17 };
    const response = await fetchHandler(new Request("https://api.example.test/v1/me"));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("17");
    expect(response.headers.get("x-ratelimit-limit")).toBe("60");
    expect(await response.json()).toMatchObject({ error: "Too many requests", retryAfterSeconds: 17 });
    expect(state.clientQuery).not.toHaveBeenCalled();
  });

  it("validates and persists profile PATCH within a committed transaction", async () => {
    state.authUser = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Test",
      jwtClaims: {
        sub: "11111111-1111-4111-8111-111111111111",
        iss: "https://auth.example.test",
        aud: "https://auth.example.test",
        exp: 4102444800,
      },
    };
    const response = await fetchHandler(new Request("https://api.example.test/v1/me", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Updated", phone: "09123456789" }),
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ user: { display_name: "Updated" } });
    expect(state.clientQuery).toHaveBeenCalledWith("COMMIT");
    expect(state.release).toHaveBeenCalledOnce();
  });

  it("ignores caller-supplied user IDs and scopes profile reads to the verified JWT subject", async () => {
    const verifiedUserId = "11111111-1111-4111-8111-111111111111";
    const attackerUserId = "22222222-2222-4222-8222-222222222222";
    state.authUser = {
      id: verifiedUserId,
      name: "Verified User",
      jwtClaims: {
        sub: verifiedUserId,
        iss: "https://auth.example.test",
        aud: "https://auth.example.test",
        exp: 4102444800,
      },
    };
    const response = await fetchHandler(new Request(
      `https://api.example.test/v1/me?user_id=${attackerUserId}&context=customer`,
    ));
    expect(response.status).toBe(200);
    const profileBootstrap = state.clientQuery.mock.calls.find(([sql]) =>
      sql.includes("INSERT INTO public.profiles"));
    expect(profileBootstrap[1][0]).toBe(verifiedUserId);
    expect(profileBootstrap[1]).not.toContain(attackerUserId);
  });

  it("ignores caller-supplied owner IDs in profile PATCH and writes only the verified JWT subject", async () => {
    const verifiedUserId = "11111111-1111-4111-8111-111111111111";
    const attackerUserId = "22222222-2222-4222-8222-222222222222";
    state.authUser = {
      id: verifiedUserId,
      name: "Verified User",
      jwtClaims: {
        sub: verifiedUserId,
        iss: "https://auth.example.test",
        aud: "https://auth.example.test",
        exp: 4102444800,
      },
    };
    const response = await fetchHandler(new Request("https://api.example.test/v1/me", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Updated",
        phone: "09123456789",
        user_id: attackerUserId,
        owner_user_id: attackerUserId,
      }),
    }));
    expect(response.status).toBe(200);
    const profileUpdate = state.clientQuery.mock.calls.find(([sql]) =>
      sql.includes("UPDATE public.profiles"));
    expect(profileUpdate[1][0]).toBe(verifiedUserId);
    expect(profileUpdate[1]).not.toContain(attackerUserId);
  });

  it("rejects invalid profile PATCH payloads without opening a transaction", async () => {
    state.authUser = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Test",
      jwtClaims: {
        sub: "11111111-1111-4111-8111-111111111111",
        iss: "https://auth.example.test",
        aud: "https://auth.example.test",
        exp: 4102444800,
      },
    };
    const response = await fetchHandler(new Request("https://api.example.test/v1/me", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "", phone: "123" }),
    }));
    expect(response.status).toBe(400);
    expect(state.clientQuery).not.toHaveBeenCalled();
  });

  it("rolls back and releases the client when a profile update fails", async () => {
    state.authUser = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Test",
      jwtClaims: {
        sub: "11111111-1111-4111-8111-111111111111",
        iss: "https://auth.example.test",
        aud: "https://auth.example.test",
        exp: 4102444800,
      },
    };
    state.failProfileUpdate = true;
    const response = await fetchHandler(new Request("https://api.example.test/v1/me", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Updated", phone: "09123456789" }),
    }));
    expect(response.status).toBe(500);
    expect(state.clientQuery).toHaveBeenCalledWith("ROLLBACK");
    expect(state.clientQuery).not.toHaveBeenCalledWith("COMMIT");
    expect(state.release).toHaveBeenCalledOnce();
  });

  it("does not expose the retired public role-request endpoint", async () => {
    state.authUser = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Test",
      jwtClaims: {
        sub: "11111111-1111-4111-8111-111111111111",
        iss: "https://auth.example.test",
        aud: "https://auth.example.test",
        exp: 4102444800,
      },
    };
    const response = await fetchHandler(new Request("https://api.example.test/v1/role-requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ role: "shop_owner" }),
    }));
    expect(response.status).toBe(404);
    expect(state.clientQuery).not.toHaveBeenCalled();
  });

});
