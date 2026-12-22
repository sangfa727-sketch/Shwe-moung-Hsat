import { describe, expect, it } from "vitest";
import {
  isNeonOperationalWorkflowReadOnly,
  NEON_OPERATIONAL_WORKFLOW_CAPABILITIES,
} from "../neon-operational-capabilities";

describe("Neon operational workflow capabilities", () => {
  it("keeps Shop management read-only until its API and tenant security are ready", () => {
    expect(NEON_OPERATIONAL_WORKFLOW_CAPABILITIES.shopManagement).toBe(false);
    expect(isNeonOperationalWorkflowReadOnly("shopManagement")).toBe(true);
  });

  it("keeps Rider delivery read-only until identity linking and delivery APIs are ready", () => {
    expect(NEON_OPERATIONAL_WORKFLOW_CAPABILITIES.riderDelivery).toBe(false);
    expect(isNeonOperationalWorkflowReadOnly("riderDelivery")).toBe(true);
  });
});
