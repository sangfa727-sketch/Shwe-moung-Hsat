import { describe, expect, it } from "vitest";
import {
  availableShells,
  hasAppContextRole,
  parsePersistedRoles,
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


describe("persisted API role parsing", () => {
  it("accepts only the currently supported persisted roles", async () => {
    expect(parsePersistedRoles(["customer"])).toEqual(["customer"]);
    expect(parsePersistedRoles(["customer", "shop_owner", "rider", "admin"])).toEqual([
      "customer", "shop_owner", "rider", "admin",
    ]);
  });

  it("deduplicates valid role assignments", async () => {
    expect(parsePersistedRoles(["customer", "customer", "rider"])).toEqual(["customer", "rider"]);
  });

  it.each([
    ["unknown staff role", ["customer", "shop_staff"]],
    ["unknown super-admin role", ["customer", "super_admin"]],
    ["empty roles", []],
    ["non-array roles", null],
    ["missing customer base role", ["rider"]],
    ["non-string role", ["customer", 42]],
  ])("fails closed for %s", async (_label, input) => {
    expect(() => parsePersistedRoles(input)).toThrow();
  });
});


describe("multi-role app context access", () => {
  it("allows every shell backed by any assigned role", () => {
    const roles = ["customer", "shop_owner", "rider"];
    expect(hasAppContextRole(roles, "customer")).toBe(true);
    expect(hasAppContextRole(roles, "shop_owner")).toBe(true);
    expect(hasAppContextRole(roles, "rider")).toBe(true);
  });

  it("allows Shop Staff in the Shop app without public signup support", () => {
    expect(hasAppContextRole(["customer", "shop_staff"], "shop_owner")).toBe(true);
  });

  it("does not grant a shell from an unrelated role", () => {
    expect(hasAppContextRole(["customer"], "rider")).toBe(false);
    expect(hasAppContextRole(["rider"], "shop_owner")).toBe(false);
  });
});
