import { describe, expect, it, vi } from "vitest";

vi.mock("./authenticated-context.mjs", () => ({
  inAuthenticatedTransaction: vi.fn((_pool, _user, callback) => callback(_pool.client)),
}));

import { handleOwner } from "./owner.mjs";

const OWNER = "11111111-1111-4111-8111-111111111111";
const ADMIN = "22222222-2222-4222-8222-222222222222";
const CUSTOMER = "33333333-3333-4333-8333-333333333333";
const user = { id: OWNER };
const url = (path) => new URL(`https://api.example.test${path}`);

function makePool({ owner = true, target = null, roles = [], ownerTarget = false, removed = true } = {}) {
  const calls = [];
  const client = { query: vi.fn(async (sql, args) => {
    calls.push([sql, args]);
    if (sql.includes("FROM public.app_owner_authorities") && args?.[0] === OWNER) {
      return { rows: owner ? [{ user_id: OWNER }] : [], rowCount: owner ? 1 : 0 };
    }
    if (sql.includes("FROM public.app_owner_authorities") && args?.[0] !== OWNER) {
      return { rows: ownerTarget ? [{ user_id: args[0] }] : [], rowCount: ownerTarget ? 1 : 0 };
    }
    if (sql.includes('FROM neon_auth."user"') && sql.includes("WHERE lower(email)")) {
      return { rows: target ? [target] : [], rowCount: target ? 1 : 0 };
    }
    if (sql.includes("SELECT role FROM public.user_roles")) {
      return { rows: roles.map((role) => ({ role })), rowCount: roles.length };
    }
    if (sql.startsWith("DELETE FROM public.user_roles")) {
      return { rows: removed ? [{ user_id: ADMIN }] : [], rowCount: removed ? 1 : 0 };
    }
    if (sql.startsWith("SELECT p.user_id")) {
      return { rows: [{ id: OWNER, name: "Owner", email: "owner@example.test", appointed_at: "2026-12-27T00:00:00Z" }] };
    }
    return { rows: [], rowCount: 1 };
  }) };
  return { client, calls };
}
const call = (pool, method, path, body) => handleOwner({ pool, user, method, url: url(path), body });

describe("App Owner authority", () => {
  it("requires an authenticated user and explicit owner authority", async () => {
    expect((await handleOwner({ pool: {}, user: null, method: "GET", url: url("/v1/owner/admins") })).status).toBe(401);
    expect((await call(makePool({ owner: false }), "GET", "/v1/owner/admins")).status).toBe(403);
  });

  it("lists administrators only to the App Owner", async () => {
    const result = await call(makePool(), "GET", "/v1/owner/admins");
    expect(result.status).toBe(200);
    expect(result.body.admins[0]).toMatchObject({ id: OWNER, email: "owner@example.test", isOwner: true });
  });

  it("appoints only an existing unassigned Neon Auth identity", async () => {
    const pool = makePool({ target: { id: ADMIN, name: "Admin", email: "admin@example.test" } });
    const result = await call(pool, "POST", "/v1/owner/admins", { email: " ADMIN@example.test " });
    expect(result.status).toBe(201);
    expect(result.body.admin).toMatchObject({ id: ADMIN, email: "admin@example.test", isOwner: false });
    expect(pool.calls.some(([sql]) => sql.includes("INSERT INTO public.user_roles"))).toBe(true);
    expect(pool.calls.some(([sql]) => sql.includes("'admin_appointed'"))).toBe(true);
  });

  it("rejects unknown, malformed, owner-self, and already-role-assigned accounts", async () => {
    expect((await call(makePool(), "POST", "/v1/owner/admins", { email: "bad" })).status).toBe(400);
    expect((await call(makePool(), "POST", "/v1/owner/admins", { email: "missing@example.test" })).status).toBe(404);
    expect((await call(makePool({ target: { id: OWNER, name: "Owner", email: "owner@example.test" } }), "POST", "/v1/owner/admins", { email: "owner@example.test" })).status).toBe(409);
    expect((await call(makePool({ target: { id: CUSTOMER, name: "Customer", email: "customer@example.test" }, roles: ["customer"] }), "POST", "/v1/owner/admins", { email: "customer@example.test" })).status).toBe(409);
  });

  it("prevents self-revocation and protects the Owner authority", async () => {
    expect((await call(makePool(), "DELETE", `/v1/owner/admins/${OWNER}`)).status).toBe(409);
    expect((await call(makePool({ ownerTarget: true }), "DELETE", `/v1/owner/admins/${ADMIN}`)).status).toBe(403);
  });

  it("revokes an ordinary admin and records an audit event", async () => {
    const pool = makePool();
    const result = await call(pool, "DELETE", `/v1/owner/admins/${ADMIN}`);
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ revoked: true, adminId: ADMIN });
    expect(pool.calls.some(([sql]) => sql.includes("'admin_revoked'"))).toBe(true);
  });
});
