import { describe, expect, it } from "vitest";
import { googleOAuthCallbackUrl } from "../oauth-routes";

describe("Google OAuth callback routes", () => {
  it.each([
    ["customer", "https://example.com/customer/"],
    ["shop_owner", "https://example.com/shop/?roleRequest=shop_owner"],
    ["rider", "https://example.com/rider/?roleRequest=rider"],
  ] as const)("maps %s to its actual static app route", (context, expected) => {
    expect(googleOAuthCallbackUrl("https://example.com", "", context)).toBe(expected);
  });

  it("preserves the GitHub Pages project base path", () => {
    expect(googleOAuthCallbackUrl(
      "https://sangfa727-sketch.github.io",
      "/Shwe-moung-Hsat",
      "shop_owner",
    )).toBe("https://sangfa727-sketch.github.io/Shwe-moung-Hsat/shop/?roleRequest=shop_owner");
  });

  it("normalizes trailing and leading slashes without duplicating separators", () => {
    expect(googleOAuthCallbackUrl("https://example.com/", "//Shwe-moung-Hsat///", "customer"))
      .toBe("https://example.com/Shwe-moung-Hsat/customer/");
  });
  it("treats a slash-only base path as the root", () => {
    expect(googleOAuthCallbackUrl("https://example.com", "/", "shop_owner"))
      .toBe("https://example.com/shop/?roleRequest=shop_owner");
  });

});
