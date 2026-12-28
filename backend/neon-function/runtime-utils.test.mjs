import { describe, expect, it, vi } from "vitest";
import {
  assertRuntimeIdentity,
  inspectRuntimeIdentity,
} from "./runtime-utils.mjs";

function diagnosticRow(overrides = {}) {
  return {
    current_user: "smh_api_runtime",
    session_user: "smh_api_runtime",
    database_name: "shwe_mong_hsat",
    can_bootstrap_owner: true,
    can_update_user_role: false,
    can_update_order_total: false,
    can_update_order_customer: false,
    can_update_rider_status: false,
    ...overrides,
  };
}

function poolWith(row) {
  return { query: vi.fn().mockResolvedValue({ rows: [row] }) };
}

describe("inspectRuntimeIdentity", () => {
  it("returns only allowlisted identity, connection classification, and privilege flags", async () => {
    const pool = poolWith(diagnosticRow());
    const diagnostic = await inspectRuntimeIdentity(pool, {
      connectionString: "postgresql://user:secret@ep-example-pooler.region.aws.neon.tech/db",
    });

    expect(diagnostic).toEqual({
      currentUser: "smh_api_runtime",
      sessionUser: "smh_api_runtime",
      databaseName: "shwe_mong_hsat",
      connectionMode: "pooled",
      privileges: {
        canBootstrapOwner: true,
        canUpdateUserRole: false,
        canUpdateOrderTotal: false,
        canUpdateOrderCustomer: false,
        canUpdateRiderStatus: false,
      },
    });
    expect(JSON.stringify(diagnostic)).not.toContain("secret");
    expect(JSON.stringify(diagnostic)).not.toContain("ep-example");
    expect(pool.query).toHaveBeenCalledOnce();
    expect(pool.query.mock.calls[0][0]).toContain("session_user AS session_user");
    expect(pool.query.mock.calls[0][0]).toContain("current_database() AS database_name");
  });

  it("classifies direct connections without returning the hostname", async () => {
    const diagnostic = await inspectRuntimeIdentity(poolWith(diagnosticRow()), {
      connectionString: "postgresql://user:secret@ep-example.region.aws.neon.tech/db",
    });
    expect(diagnostic.connectionMode).toBe("direct");
    expect(JSON.stringify(diagnostic)).not.toContain("ep-example");
  });

  it("uses unknown connection mode for missing or malformed connection strings", async () => {
    await expect(inspectRuntimeIdentity(poolWith(diagnosticRow())))
      .resolves.toMatchObject({ connectionMode: "unknown" });
    await expect(inspectRuntimeIdentity(poolWith(diagnosticRow()), {
      connectionString: "not-a-url",
    })).resolves.toMatchObject({ connectionMode: "unknown" });
  });

  it("rejects an empty diagnostic result", async () => {
    await expect(inspectRuntimeIdentity(poolWith(undefined)))
      .rejects.toThrow("Database runtime diagnostic returned no identity");
  });
});

describe("assertRuntimeIdentity", () => {
  it("accepts the restricted runtime role for both current_user and session_user", async () => {
    const pool = poolWith(diagnosticRow());

    await expect(assertRuntimeIdentity(pool)).resolves.toMatchObject({
      currentUser: "smh_api_runtime",
      sessionUser: "smh_api_runtime",
    });
  });

  it("rejects an elevated current_user", async () => {
    const pool = poolWith(diagnosticRow({ current_user: "shwe_mong_hsat_app" }));
    await expect(assertRuntimeIdentity(pool)).rejects.toThrow("Database runtime role mismatch");
  });

  it("rejects an elevated session_user even when current_user is restricted", async () => {
    const pool = poolWith(diagnosticRow({ session_user: "shwe_mong_hsat_app" }));
    await expect(assertRuntimeIdentity(pool)).rejects.toThrow("Database runtime role mismatch");
  });

  it("fails closed when the Owner bootstrap execute grant is missing", async () => {
    const pool = poolWith(diagnosticRow({ can_bootstrap_owner: false }));
    await expect(assertRuntimeIdentity(pool))
      .rejects.toThrow("Database runtime privilege boundary mismatch");
  });

  it.each([
    ["user role", { can_update_user_role: true }],
    ["order total", { can_update_order_total: true }],
    ["order customer", { can_update_order_customer: true }],
    ["rider status", { can_update_rider_status: true }],
  ])("rejects an unexpected direct update grant for %s", async (_label, overrides) => {
    const pool = poolWith(diagnosticRow(overrides));
    await expect(assertRuntimeIdentity(pool))
      .rejects.toThrow("Database runtime privilege boundary mismatch");
  });

  it("fails closed when the database identity cannot be read", async () => {
    const pool = { query: vi.fn().mockRejectedValue(new Error("database unavailable")) };
    await expect(assertRuntimeIdentity(pool)).rejects.toThrow("database unavailable");
  });
});
