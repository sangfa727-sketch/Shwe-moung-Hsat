import { describe, expect, it, vi } from "vitest";
import { getRoleRequestEligibility } from "./role-request-utils.mjs";

function clientWith(roles, pending = []) {
  return {
    query: vi.fn()
      .mockResolvedValueOnce({ rows: roles.map((role) => ({ role })) })
      .mockResolvedValueOnce({ rows: pending.map((requested_role) => ({ requested_role })) }),
  };
}

describe("getRoleRequestEligibility", () => {
  it("allows Customer-only accounts to apply for either elevated role", async () => {
    for (const role of ["shop_owner", "rider"]) {
      await expect(getRoleRequestEligibility(clientWith(["customer"]), "user-123", role))
        .resolves.toEqual({ allowed: true, reason: null });
    }
  });

  it.each([
    { roles: ["customer", "shop_owner"], requested: "rider" },
    { roles: ["customer", "rider"], requested: "shop_owner" },
    { roles: ["customer", "admin"], requested: "rider" },
    { roles: ["customer", "shop_owner", "rider"], requested: "admin" },
  ])("rejects non-Customer-only accounts: $roles -> $requested", async ({ roles, requested }) => {
    await expect(getRoleRequestEligibility(clientWith(roles), "user-123", requested))
      .resolves.toEqual({ allowed: false, reason: "customer_role_required" });
  });

  it.each([
    { roles: [], requested: "rider", reason: "customer_role_required" },
    { roles: ["shop_owner"], requested: "rider", reason: "customer_role_required" },
    { roles: ["customer", "rider"], requested: "rider", reason: "role_already_assigned" },
    { roles: ["customer", "shop_owner"], requested: "shop_owner", reason: "role_already_assigned" },
  ])("rejects ineligible role sets: $roles -> $requested", async ({ roles, requested, reason }) => {
    await expect(getRoleRequestEligibility(clientWith(roles), "user-123", requested))
      .resolves.toEqual({ allowed: false, reason });
  });

  it("does not allow a duplicate pending request for the same role", async () => {
    await expect(getRoleRequestEligibility(clientWith(["customer"], ["rider"]), "user-123", "rider"))
      .resolves.toEqual({ allowed: false, reason: "request_already_pending" });
  });

  it("does not overwrite a different pending role request", async () => {
    await expect(getRoleRequestEligibility(clientWith(["customer", "shop_owner"], ["shop_owner"]), "user-123", "rider"))
      .resolves.toEqual({ allowed: false, reason: "different_request_pending" });
  });

  it("does not query pending requests when Customer baseline is missing", async () => {
    const client = clientWith(["rider"]);
    await expect(getRoleRequestEligibility(client, "user-123", "shop_owner"))
      .resolves.toEqual({ allowed: false, reason: "customer_role_required" });
    expect(client.query).toHaveBeenCalledTimes(1);
  });
});
