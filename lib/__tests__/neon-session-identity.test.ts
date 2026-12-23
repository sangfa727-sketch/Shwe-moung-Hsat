import { describe, expect, it } from "vitest";
import { assertNeonProfileSessionIdentity } from "../neon-session-identity";

describe("Neon session/profile identity guard", () => {
  it("accepts a profile belonging to the active session", () => {
    expect(() => assertNeonProfileSessionIdentity("user-a", "user-a")).not.toThrow();
  });

  it("rejects a profile belonging to a different account", () => {
    expect(() => assertNeonProfileSessionIdentity("user-a", "user-b"))
      .toThrow("Session/Profile identity mismatch");
  });

  it("rejects missing profile identity", () => {
    expect(() => assertNeonProfileSessionIdentity("", "user-a"))
      .toThrow("Session/Profile identity mismatch");
  });

  it("rejects missing session identity", () => {
    expect(() => assertNeonProfileSessionIdentity("user-a", ""))
      .toThrow("Session/Profile identity mismatch");
  });
});
