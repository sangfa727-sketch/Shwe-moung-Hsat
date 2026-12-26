import { describe, expect, it, vi } from "vitest";
import { handleCustomerAccount } from "./customer-account.mjs";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "99999999-9999-4999-8999-999999999999";
const WARD_ID = "33333333-3333-4333-8333-333333333333";
const ADDRESS_ID = "44444444-4444-4444-8444-444444444444";
const SHOP_ID = "22222222-2222-4222-8222-222222222222";

function user(id = USER_A) {
  return {
    id,
    jwtClaims: { sub: id, iss: "https://auth.example.test", aud: "https://auth.example.test", exp: Math.floor(Date.now() / 1000) + 3600 },
  };
}
function poolWith(handler) {
  const client = { query: vi.fn(async (sql, args) => {
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql) || sql.includes("set_config")) return { rows: [], rowCount: 0 };
    return handler(sql, args);
  }), release: vi.fn() };
  return { connect: vi.fn(async () => client), client };
}
const url = (path) => new URL(`https://api.example.test${path}`);
const call = (pool, opts) => handleCustomerAccount({ pool, user: user(), method: "GET", url: url("/v1/me/addresses"), ...opts });

describe("customer account API auth", () => {
  it("returns null for non-account routes", async () => {
    const pool = poolWith(async () => ({ rows: [] }));
    expect(await call(pool, { url: url("/v1/catalogue/wards") })).toBeNull();
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated requests without querying", async () => {
    const pool = poolWith(async () => ({ rows: [] }));
    for (const [method, path] of [["GET", "/v1/me/addresses"], ["POST", "/v1/me/addresses"],
      ["DELETE", `/v1/me/addresses/${ADDRESS_ID}`], ["GET", "/v1/me/favourites"],
      ["POST", "/v1/me/favourites"], ["DELETE", `/v1/me/favourites/${SHOP_ID}`]]) {
      const res = await call(pool, { user: null, method, url: url(path), body: {} });
      expect(res.status).toBe(401);
    }
    expect(pool.connect).not.toHaveBeenCalled();
  });
});

describe("customer addresses", () => {
  it("lists only the caller's addresses (user_id bound, never interpolated)", async () => {
    const pool = poolWith(async (sql, args) => {
      expect(sql).toContain("WHERE user_id = $1::uuid");
      expect(sql).not.toContain(USER_A);
      expect(args[0]).toBe(USER_A);
      return { rows: [{ id: ADDRESS_ID, label: "အိမ်", ward_id: WARD_ID, address: "၁၂၃ လမ်း", landmark: "", is_default: true }] };
    });
    const res = await call(pool, {});
    expect(res.status).toBe(200);
    expect(res.body.addresses[0]).toMatchObject({ id: ADDRESS_ID, wardId: WARD_ID, isDefault: true });
  });

  it("creates an address scoped to the caller and clears other defaults", async () => {
    const seen = [];
    const pool = poolWith(async (sql, args) => {
      seen.push([sql, args]);
      if (sql.includes("count(*)")) return { rows: [{ n: 1 }] };
      if (sql.includes("FROM public.wards")) return { rows: [{ id: WARD_ID }], rowCount: 1 };
      if (sql.startsWith("UPDATE public.customer_addresses SET is_default = false")) return { rows: [], rowCount: 1 };
      return { rows: [{ id: ADDRESS_ID, label: "အိမ်", ward_id: WARD_ID, address: "၁၂၃", landmark: "", is_default: true }], rowCount: 1 };
    });
    const res = await call(pool, { method: "POST", body: { label: "အိမ်", wardId: WARD_ID, address: "၁၂၃", isDefault: true } });
    expect(res.status).toBe(201);
    const insert = seen.find(([sql]) => sql.includes("INSERT INTO public.customer_addresses"));
    expect(insert[1][0]).toBe(USER_A);
    expect(seen.some(([sql]) => sql.includes("is_default = false"))).toBe(true);
  });

  it("rejects invalid address bodies and inactive wards", async () => {
    const pool = poolWith(async (sql) => sql.includes("count(*)") ? { rows: [{ n: 0 }] } : { rows: [], rowCount: 0 });
    expect((await call(pool, { method: "POST", body: { wardId: "nope", address: "x" } })).status).toBe(400);
    expect((await call(pool, { method: "POST", body: { wardId: WARD_ID, address: "" } })).status).toBe(400);
    expect((await call(pool, { method: "POST", body: { wardId: WARD_ID, address: "x".repeat(501) } })).status).toBe(400);
    expect((await call(pool, { method: "POST", body: { wardId: WARD_ID, address: "ok" } })).status).toBe(400); // ward not found
  });

  it("user B cannot patch or delete user A's address (scoped WHERE, 404)", async () => {
    const pool = poolWith(async (sql, args) => {
      expect(sql).toContain("user_id = $1::uuid");
      expect(args[0]).toBe(USER_B);
      return { rows: [], rowCount: 0 };
    });
    const patch = await call(pool, { user: user(USER_B), method: "PATCH", url: url(`/v1/me/addresses/${ADDRESS_ID}`), body: { label: "hacked" } });
    expect(patch.status).toBe(404);
    const del = await call(pool, { user: user(USER_B), method: "DELETE", url: url(`/v1/me/addresses/${ADDRESS_ID}`) });
    expect(del.status).toBe(404);
  });
});

describe("customer favourites", () => {
  it("lists only caller's favourites for visible shops", async () => {
    const pool = poolWith(async (sql, args) => {
      expect(sql).toContain("f.user_id = $1::uuid");
      expect(sql).toContain("approval_status = 'approved'");
      expect(args).toEqual([USER_A]);
      return { rows: [{ shop_id: SHOP_ID }] };
    });
    const res = await call(pool, { url: url("/v1/me/favourites") });
    expect(res).toMatchObject({ status: 200, body: { favouriteShopIds: [SHOP_ID] } });
  });

  it("adds a favourite only for an approved non-suspended shop", async () => {
    const pool = poolWith(async (sql, args) => {
      expect(sql).toContain("approval_status = 'approved'");
      expect(args).toEqual([USER_A, SHOP_ID]);
      return { rows: [{ shop_id: SHOP_ID }], rowCount: 1 };
    });
    const res = await call(pool, { method: "POST", url: url("/v1/me/favourites"), body: { shopId: SHOP_ID } });
    expect(res.status).toBe(201);
  });

  it("invisible shop favourite is 404; user B delete is scoped and 404", async () => {
    const pool = poolWith(async () => ({ rows: [], rowCount: 0 }));
    expect((await call(pool, { method: "POST", url: url("/v1/me/favourites"), body: { shopId: SHOP_ID } })).status).toBe(404);
    const poolB = poolWith(async (sql, args) => {
      expect(args).toEqual([USER_B, SHOP_ID]);
      return { rows: [], rowCount: 0 };
    });
    expect((await call(poolB, { user: user(USER_B), method: "DELETE", url: url(`/v1/me/favourites/${SHOP_ID}`) })).status).toBe(404);
    expect((await call(pool, { method: "POST", url: url("/v1/me/favourites"), body: { shopId: "nope" } })).status).toBe(400);
  });
});
