import { describe, expect, it } from "vitest";
import { canContinueRoleRequest } from "../role-request-flow";

describe("canContinueRoleRequest", () => {
  it("allows an explicit matching OAuth intent for a Customer baseline", () => {
    expect(canContinueRoleRequest(["customer"], "shop_owner", "shop_owner", null)).toBe(true);
  });

  it("allows a multi-role account to apply for another role", () => {
    expect(canContinueRoleRequest(["customer", "shop_owner"], "rider", "rider", null)).toBe(true);
    expect(canContinueRoleRequest(["customer", "rider"], "shop_owner", "shop_owner", null)).toBe(true);
  });

  it("allows an existing matching pending request without a query parameter", () => {
    expect(canContinueRoleRequest(["customer", "shop_owner"], "rider", null, {
      requested_role: "rider", status: "pending",
    })).toBe(true);
  });

  it("allows a matching rejected request to be resubmitted", () => {
    expect(canContinueRoleRequest(["customer", "rider"], "shop_owner", null, {
      requested_role: "shop_owner", status: "rejected",
    })).toBe(true);
  });

  it("rejects a request for a different role while another request is pending", () => {
    expect(canContinueRoleRequest(["customer"], "shop_owner", "shop_owner", {
      requested_role: "rider", status: "pending",
    })).toBe(false);
  });

  it("allows an explicit new request after a different role request was rejected or approved", () => {
    expect(canContinueRoleRequest(["customer"], "shop_owner", "shop_owner", {
      requested_role: "rider", status: "rejected",
    })).toBe(true);
    expect(canContinueRoleRequest(["customer", "rider"], "shop_owner", "shop_owner", {
      requested_role: "rider", status: "approved",
    })).toBe(true);
  });

  it("does not allow an approved request until the persisted role changes", () => {
    expect(canContinueRoleRequest(["customer"], "shop_owner", "shop_owner", {
      requested_role: "shop_owner", status: "approved",
    })).toBe(false);
  });

  it("rejects accounts without Customer baseline", () => {
    expect(canContinueRoleRequest(["shop_owner"], "rider", "rider", null)).toBe(false);
  });

  it("rejects applying for a role already assigned", () => {
    expect(canContinueRoleRequest(["customer", "rider"], "rider", "rider", null)).toBe(false);
  });

  it("rejects a Customer with no matching request or explicit intent", () => {
    expect(canContinueRoleRequest(["customer"], "rider", null, null)).toBe(false);
  });
});
