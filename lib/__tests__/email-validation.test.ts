import { describe, expect, it } from "vitest";
import { isValidEmailAddress } from "../email-validation";

describe("isValidEmailAddress", () => {
  it.each([
    "person@example.com",
    "first.last+tag@example.co.uk",
    " user@example.com ",
  ])("accepts valid email shape: %s", (email) => {
    expect(isValidEmailAddress(email)).toBe(true);
  });

  it.each([
    "",
    "plain-text",
    "@example.com",
    "person@",
    "person@example",
    "person example@example.com",
    "person@@example.com",
    "person@example..com",
  ])("rejects invalid email shape: %s", (email) => {
    expect(isValidEmailAddress(email)).toBe(false);
  });
});
