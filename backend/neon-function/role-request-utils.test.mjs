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
    { roles: [] },
    { roles: ["shop_owner"] },
    { roles: ["rider"] },
    { roles: ["admin"] },
    { roles: ["customer", "shop_owner"] },
    { roles: ["customer", "rider"] },
    { roles: ["customer", "admin"] },
  ])("rejects persisted role sets: $roles", async ({ roles }) => {
    await expect(isCustomerOnlyRoleRequest(clientWithRoles(roles), "user-123"))
      .resolves.toBe(false);
  });
});
