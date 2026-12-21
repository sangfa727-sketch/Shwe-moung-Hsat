import { describe, expect, it } from "vitest";
import { isCustomerOnlyRoleSet } from "./role-request-utils.mjs";

describe("isCustomerOnlyRoleSet", () => {
  it("allows exactly one Customer role", () => {
    expect(isCustomerOnlyRoleSet(["customer"])).toBe(true);
  });

  it.each([
    [],
    ["shop_owner"],
    ["rider"],
    ["admin"],
    ["customer", "shop_owner"],
    ["customer", "rider"],
    ["customer", "admin"],
    null,
    undefined,
    "customer",
  ])("rejects non-Customer-only role sets: %j", (roles) => {
    expect(isCustomerOnlyRoleSet(roles)).toBe(false);
  });
});
