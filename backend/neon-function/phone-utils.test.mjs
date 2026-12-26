import { describe, expect, it } from "vitest";
import { isValidMyanmarPhone, normalizePhone } from "./phone-utils.mjs";

describe("Myanmar phone validation", () => {
  it.each([
    ["09123456789", "09123456789"],
    ["+959123456789", "09123456789"],
    ["959123456789", "09123456789"],
    ["၀၉၁၂၃၄၅၆၇၈၉", "09123456789"],
    ["09 123-456-789", "09123456789"],
  ])("normalizes %s", (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
    expect(isValidMyanmarPhone(input)).toBe(true);
  });

  it.each(["", "09123456", "091234567890", "08123456789", "abc09123456789", "+1 5551234567"])(
    "rejects invalid number %s", (input) => {
      expect(isValidMyanmarPhone(input)).toBe(false);
    },
  );
});
