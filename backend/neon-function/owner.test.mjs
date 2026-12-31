import { describe, expect, it, vi } from "vitest";

vi.mock("./authenticated-context.mjs", () => ({
  inAuthenticatedTransaction: vi.fn((_pool, _user, callback) => callback(_pool.client)),
}));

import { handleOwner } from "./owner.mjs";

const OWNER = "11111111-1111-4111-8111-111111111111";
const ADMIN = "22222222-2222-4222-8222-222222222222";
const user = { id: OWNER };
const url = (path) => new URL(`https://api.example.test${path}`);

function makePool({ owner = true, migrationStatus = { latestVersion: 14, migrations: [{ version: 14, name: "shop_owner_management_read_grants", appliedAt: "2026-12-28T00:00:00Z", checksumPresent: false }] }, appointResult = { status: "created", id: ADMIN, name: "Admin", email: "admin@example.test", isOwner: false }, revokeResult = "revoked" } = {}) {
  const calls = [];
  const client = { query: vi.fn(async (sql, args) => {
    calls.push([sql, args]);
    if (sql.includes("FROM public.app_owner_authorities") && args?.[0] === OWNER) {
      return { rows: owner ? [{ user_id: OWNER }] : [], rowCount: owner ? 1 : 0 };
    }
    if (sql.includes("private.get_migration_status")) return { rows: [{ status: migrationStatus }], rowCount: 1 };
    if (sql.includes("private.appoint_admin")) return { rows: [{ result: appointResult }], rowCount: 1 };
    if (sql.includes("private.revoke_admin")) return { rows: [{ result: revokeResult }], rowCount: 1 };
    if (sql.startsWith("SELECT p.user_id")) {
      return { rows: [{ id: OWNER, name: "Owner", email: "owner@example.test", appointed_at: "2026-12-27T00:00:00Z" }] };
    }
    return { rows: [], rowCount: 1 };
  }) };
  return { client, calls };
}
const call = (pool, method, path, body) => handleOwner({ pool, ownerCommandPool: pool, user, method, url: url(path), body });

describe("App Owner authority", () => {
  it("requires an authenticated user and explicit owner authority", async () => {
    expect((await handleOwner({ pool: {}, user: null, method: "GET", url: url("/v1/owner/admins") })).status).toBe(401);
    expect((await call(makePool({ owner: false }), "GET", "/v1/owner/admins")).status).toBe(403);
  });

  it("returns read-only migration history only to the App Owner", async () => {
    const pool = makePool();
    const result = await call(pool, "GET", "/v1/owner/migrations");
    expect(result.status).toBe(200);
    expect(result.body.environment).toMatch(/^(development|production|unknown)$/);
    expect(result.body.latestVersion).toBe(14);
    expect(result.body.migrations[0]).toMatchObject({ version: 14, checksumPresent: false });
    expect(pool.calls.some(([sql]) => sql.includes("private.get_migration_status"))).toBe(true);
    const deniedPool = makePool({ owner: false });
    expect((await call(deniedPool, "GET", "/v1/owner/migrations")).status).toBe(403);
    expect(deniedPool.calls.some(([sql]) => sql.includes("private.get_migration_status"))).toBe(false);
    expect((await call(makePool({ migrationStatus: null }), "GET", "/v1/owner/migrations")).status).toBe(503);
  });

  it("rejects malformed, duplicate, unordered, or inconsistent migration history", async () => {
    const valid = {
      latestVersion: 2,
      migrations: [
        { version: 1, name: "core_schema", appliedAt: "2026-12-01T00:00:00.000Z", checksumPresent: true },
        { version: 2, name: "second_migration", appliedAt: "2026-12-02T00:00:00.000Z", checksumPresent: false },
      ],
    };
    const invalid = [
      { ...valid, latestVersion: 1 },
      { ...valid, migrations: [valid.migrations[0], { ...valid.migrations[1], version: 1 }] },
      { ...valid, migrations: [{ ...valid.migrations[0], version: 2 }, valid.migrations[1]] },
      { ...valid, migrations: [{ ...valid.migrations[0], appliedAt: "not-a-date" }, valid.migrations[1]] },
      { ...valid, migrations: [{ ...valid.migrations[0], name: "" }, valid.migrations[1]] },
      { ...valid, migrations: [{ ...valid.migrations[0], checksumPresent: "yes" }, valid.migrations[1]] },
      { latestVersion: 1, migrations: [{ version: 1, name: "core_schema", checksumPresent: true }] },
      [],
    ];
    for (const migrationStatus of invalid) {
      expect((await call(makePool({ migrationStatus }), "GET", "/v1/owner/migrations")).status).toBe(503);
    }
    expect((await call(makePool({ migrationStatus: { latestVersion: 0, migrations: [] } }), "GET", "/v1/owner/migrations")).status).toBe(200);
    const gapped = {
      latestVersion: 3,
      migrations: [
        { version: 1, name: "core_schema", appliedAt: "2026-12-01T00:00:00.000Z", checksumPresent: true },
        { version: 3, name: "third_migration", appliedAt: "2026-12-03T00:00:00.000Z", checksumPresent: true },
      ],
    };
    const gapResult = await call(makePool({ migrationStatus: gapped }), "GET", "/v1/owner/migrations");
    expect(gapResult.status).toBe(200);
    expect(gapResult.body.migrations.map((row) => row.version)).toEqual([1, 3]);
  });

  it("lists administrators only to the App Owner", async () => {
    const result = await call(makePool(), "GET", "/v1/owner/admins");
    expect(result.status).toBe(200);
    expect(result.body.admins[0]).toMatchObject({ id: OWNER, email: "owner@example.test", isOwner: true });
  });

  it("returns paginated authority audit history only to the App Owner", async () => {
    const pool = makePool();
    const result = await call(pool, "GET", "/v1/owner/audit?limit=25&offset=5");
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ events: [], limit: 25, offset: 5 });
    expect(pool.calls.some(([sql]) => sql.includes("FROM public.admin_authority_audit"))).toBe(true);
    expect((await call(makePool(), "GET", "/v1/owner/audit?limit=101")).status).toBe(400);
  });

  it("appoints only an existing unassigned Neon Auth identity", async () => {
    const pool = makePool();
    const result = await call(pool, "POST", "/v1/owner/admins", { email: " ADMIN@example.test " });
    expect(result.status).toBe(201);
    expect(result.body.admin).toMatchObject({ id: ADMIN, email: "admin@example.test", isOwner: false });
    expect(pool.calls.some(([sql]) => sql.includes("private.appoint_admin"))).toBe(true);
  });

  it("rejects unknown, malformed, owner-self, and already-role-assigned accounts", async () => {
    expect((await call(makePool(), "POST", "/v1/owner/admins", { email: "bad" })).status).toBe(400);
    expect((await call(makePool({ appointResult: { status: "identity_not_found" } }), "POST", "/v1/owner/admins", { email: "missing@example.test" })).status).toBe(404);
    expect((await call(makePool({ appointResult: { status: "owner_already_admin" } }), "POST", "/v1/owner/admins", { email: "owner@example.test" })).status).toBe(409);
    expect((await call(makePool({ appointResult: { status: "role_conflict" } }), "POST", "/v1/owner/admins", { email: "customer@example.test" })).status).toBe(409);
  });

  it("prevents self-revocation and protects the Owner authority", async () => {
    expect((await call(makePool({ revokeResult: "self_revoke" }), "DELETE", `/v1/owner/admins/${OWNER}`)).status).toBe(409);
    expect((await call(makePool({ revokeResult: "owner_protected" }), "DELETE", `/v1/owner/admins/${ADMIN}`)).status).toBe(403);
  });

  it("revokes an ordinary admin and records an audit event", async () => {
    const pool = makePool();
    const result = await call(pool, "DELETE", `/v1/owner/admins/${ADMIN}`);
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ revoked: true, adminId: ADMIN });
    expect(pool.calls.some(([sql]) => sql.includes("private.revoke_admin"))).toBe(true);
  });
});
