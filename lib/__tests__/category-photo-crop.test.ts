import { describe, expect, it } from "vitest";
import { clampCategoryPhotoOffset, maxCategoryPhotoOffset } from "../category-photo-crop";

describe("category photo crop drag bounds", () => {
  it.each([
    [0.5, 1, "x", 0],
    [1, 1, "x", 0],
    [1.5, 1, "x", 0.25],
    [2, 1, "x", 0.5],
    [3, 1, "x", 1],
    [2, 2, "x", 0.5],
    [2, 2, "y", 0],
    [2, 0.5, "x", 0],
    [2, 0.5, "y", 0.5],
    [3, 2, "y", 0.25],
  ] as const)("calculates the visible drag bound at zoom %s aspect %s axis %s", (zoom, aspect, axis, expected) => {
    expect(maxCategoryPhotoOffset(zoom, aspect, axis)).toBeCloseTo(expected);
  });

  it("does not permit movement when the image does not cover the crop axis", () => {
    expect(clampCategoryPhotoOffset(0.5, 1, 2, "y")).toBe(0);
    expect(clampCategoryPhotoOffset(-0.5, 1, 0.5, "x")).toBe(0);
  });

  it("clamps both drag directions to visible image bounds", () => {
    expect(clampCategoryPhotoOffset(9, 2, 1, "x")).toBe(0.5);
    expect(clampCategoryPhotoOffset(-9, 2, 1, "x")).toBe(-0.5);
    expect(clampCategoryPhotoOffset(9, 2, 2, "y")).toBe(0);
    expect(clampCategoryPhotoOffset(0.2, 2, 1, "x")).toBe(0.2);
  });

  it("fails closed for non-finite inputs and bounds invalid values", () => {
    expect(maxCategoryPhotoOffset(Number.NaN)).toBe(0);
    expect(maxCategoryPhotoOffset(Number.POSITIVE_INFINITY)).toBe(0);
    expect(maxCategoryPhotoOffset(0)).toBe(0);
    expect(maxCategoryPhotoOffset(10)).toBe(1);
    expect(maxCategoryPhotoOffset(2, Number.NaN, "x")).toBe(0.5);
    expect(clampCategoryPhotoOffset(Number.NaN, 3)).toBe(0);
    expect(clampCategoryPhotoOffset(1, 0.5)).toBe(0);
  });
});
