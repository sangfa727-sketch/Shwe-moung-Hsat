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

  it("keeps public signup limited to customer", () => {
    expect(isPublicSignupRole("customer")).toBe(true);
    expect(isPublicSignupRole("shop_owner")).toBe(false);
    expect(isPublicSignupRole("rider")).toBe(false);
    expect(isPublicSignupRole("shop_staff")).toBe(false);
    expect(isPublicSignupRole("admin")).toBe(false);
    expect(isPublicSignupRole("super_admin")).toBe(false);
  });

  it("requires owner invitation for staff and internal provisioning for admin roles", () => {
    expect(ROLE_PROVISIONING.shop_owner).toBe("internal");
    expect(ROLE_PROVISIONING.rider).toBe("internal");
    expect(ROLE_PROVISIONING.shop_staff).toBe("shop_invitation");
    expect(ROLE_PROVISIONING.admin).toBe("internal");
    expect(ROLE_PROVISIONING.super_admin).toBe("internal");
  });

  it("maps one active role to one app shell", () => {
    expect(availableShells(["shop_owner"])).toEqual(["shop"]);
    expect(availableShells(["customer"])).toEqual(["customer"]);
  });
});


describe("persisted API role parsing", () => {
  it("accepts only the currently supported persisted roles", async () => {
    expect(parsePersistedRoles(["customer"])).toEqual(["customer"]);
    expect(parsePersistedRoles(["shop_owner"])).toEqual(["shop_owner"]);
    expect(parsePersistedRoles(["rider"])).toEqual(["rider"]);
    expect(parsePersistedRoles(["admin"])).toEqual(["admin"]);
  });

  it("rejects duplicate or multi-role assignments", () => {
    expect(() => parsePersistedRoles(["customer", "customer"])).toThrow();
    expect(() => parsePersistedRoles(["customer", "shop_owner"])).toThrow();
    expect(() => parsePersistedRoles(["customer", "rider"])).toThrow();
  });

  it.each([
    ["unknown staff role", ["shop_staff"]],
    ["unknown super-admin role", ["super_admin"]],
    ["empty roles", []],
    ["non-array roles", null],
    ["multiple roles", ["customer", "rider"]],
    ["non-string role", ["customer", 42]],
  ])("fails closed for %s", async (_label, input) => {
    expect(() => parsePersistedRoles(input)).toThrow();
  });
});


describe("multi-role app context access", () => {
  it("allows only the shell backed by the single active role", () => {
    expect(hasAppContextRole(["customer"], "customer")).toBe(true);
    expect(hasAppContextRole(["shop_owner"], "shop_owner")).toBe(true);
    expect(hasAppContextRole(["rider"], "rider")).toBe(true);
    expect(hasAppContextRole(["customer", "shop_owner"], "shop_owner")).toBe(false);
  });

  it("does not treat Shop Staff as a global Shop Owner role", () => {
    expect(hasAppContextRole(["shop_staff"], "shop_owner")).toBe(false);
  });

  it("does not grant a shell from an unrelated role", () => {
    expect(hasAppContextRole(["customer"], "rider")).toBe(false);
    expect(hasAppContextRole(["rider"], "shop_owner")).toBe(false);
  });
});
