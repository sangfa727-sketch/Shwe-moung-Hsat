import { describe, expect, it, vi } from "vitest";
import { assertRuntimeIdentity } from "./runtime-utils.mjs";

describe("assertRuntimeIdentity", () => {
  it("accepts only the restricted API runtime role", async () => {
    const pool = {
      query: vi.fn().mockResolvedValue({ rows: [{ role: "smh_api_runtime" }] }),
    };

    await expect(assertRuntimeIdentity(pool)).resolves.toBeUndefined();
    expect(pool.query).toHaveBeenCalledWith("SELECT current_user AS role");
  });

  it("rejects the elevated migration/application owner", async () => {
    const pool = {
      query: vi.fn().mockResolvedValue({ rows: [{ role: "shwe_mong_hsat_app" }] }),
    };

    await expect(assertRuntimeIdentity(pool)).rejects.toThrow("Database runtime role mismatch");
  });

  it("fails closed when the database identity cannot be read", async () => {
    const pool = {
      query: vi.fn().mockRejectedValue(new Error("database unavailable")),
    };

    await expect(assertRuntimeIdentity(pool)).rejects.toThrow("database unavailable");
  });
});
