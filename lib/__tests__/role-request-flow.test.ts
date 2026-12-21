import { describe, expect, it } from "vitest";
import { canContinueRoleRequest } from "../role-request-flow";

describe("canContinueRoleRequest", () => {
  it("allows an explicit matching OAuth intent before a request is submitted", () => {
    expect(canContinueRoleRequest("customer", "shop_owner", "shop_owner", null)).toBe(true);
  });

  it("allows an existing matching pending request without a query parameter", () => {
    expect(canContinueRoleRequest("customer", "rider", null, {
      requested_role: "rider", status: "pending",
    })).toBe(true);
  });

  it("allows a matching rejected request to be resubmitted", () => {
    expect(canContinueRoleRequest("customer", "shop_owner", null, {
      requested_role: "shop_owner", status: "rejected",
    })).toBe(true);
  });

  it("rejects a request for a different role", () => {
    expect(canContinueRoleRequest("customer", "shop_owner", "shop_owner", {
      requested_role: "rider", status: "pending",
    })).toBe(false);
  });

  it("does not allow an approved request until the persisted role changes", () => {
    expect(canContinueRoleRequest("customer", "shop_owner", "shop_owner", {
      requested_role: "shop_owner", status: "approved",
    })).toBe(false);
  });

  it("never allows elevated roles through the customer application flow", () => {
    expect(canContinueRoleRequest("shop_owner", "shop_owner", "shop_owner", null)).toBe(false);
  });

  it("rejects a Customer with no matching request or explicit intent", () => {
    expect(canContinueRoleRequest("customer", "rider", null, null)).toBe(false);
  });
});
