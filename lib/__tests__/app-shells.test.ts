import { describe, expect, it } from "vitest";
import {
  availableShells,
  canEnterShell,
  isPublicSignupRole,
  ROLE_PROVISIONING,
  shellForRole,
} from "../app-shells";

describe("six-role app shell policy", () => {
  it.each([
    ["customer", "customer"],
    ["shop_owner", "shop"],
    ["shop_staff", "shop"],
    ["rider", "rider"],
    ["admin", "internal_admin"],
    ["super_admin", "internal_admin"],
  ] as const)("routes %s only to %s", (role, shell) => {
    expect(shellForRole(role)).toBe(shell);
    expect(canEnterShell(role, shell)).toBe(true);
    const otherShells = (["customer", "shop", "rider", "internal_admin"] as const)
      .filter((candidate) => candidate !== shell);
    for (const other of otherShells) expect(canEnterShell(role, other)).toBe(false);
  });

  it("keeps public signup limited to customer, shop owner and rider", () => {
    expect(isPublicSignupRole("customer")).toBe(true);
    expect(isPublicSignupRole("shop_owner")).toBe(true);
    expect(isPublicSignupRole("rider")).toBe(true);
    expect(isPublicSignupRole("shop_staff")).toBe(false);
    expect(isPublicSignupRole("admin")).toBe(false);
    expect(isPublicSignupRole("super_admin")).toBe(false);
  });

  it("requires owner invitation for staff and internal provisioning for admin roles", () => {
    expect(ROLE_PROVISIONING.shop_staff).toBe("shop_invitation");
    expect(ROLE_PROVISIONING.admin).toBe("internal");
    expect(ROLE_PROVISIONING.super_admin).toBe("internal");
  });

  it("deduplicates shells for accounts with multiple assigned roles", () => {
    expect(availableShells(["shop_owner", "shop_staff", "customer"])).toEqual([
      "shop",
      "customer",
    ]);
    expect(availableShells(["admin", "super_admin"])).toEqual(["internal_admin"]);
  });
});
