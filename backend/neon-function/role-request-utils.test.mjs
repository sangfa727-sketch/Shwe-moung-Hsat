import { describe, expect, it, vi } from "vitest";
import { isCustomerOnlyRoleRequest } from "./role-request-utils.mjs";

function clientWithRoles(roles) {
  return {
    query: vi.fn().mockResolvedValue({ rows: roles.map((role) => ({ role })) }),
  };
}

describe("isCustomerOnlyRoleRequest", () => {
  it("accepts exactly one persisted Customer role for the authenticated subject", async () => {
    const client = clientWithRoles(["customer"]);
    await expect(isCustomerOnlyRoleRequest(client, "user-123")).resolves.toBe(true);
    expect(client.query).toHaveBeenCalledWith(
      "SELECT role FROM public.user_roles WHERE user_id = $1::uuid ORDER BY role",
      ["user-123"],
    );
  });

  it.each([
    [],
    ["shop_owner"],
    ["rider"],
    ["admin"],
    ["customer", "shop_owner"],
    ["customer", "rider"],
    ["customer", "admin"],
  ])("rejects persisted role sets: %j", async (roles) => {
    await expect(isCustomerOnlyRoleRequest(clientWithRoles(roles), "user-123"))
      .resolves.toBe(false);
  });
});
