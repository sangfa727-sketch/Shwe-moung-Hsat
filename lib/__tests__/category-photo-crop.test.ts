import { describe, expect, it } from "vitest";
import { clampCategoryPhotoOffset, maxCategoryPhotoOffset } from "../category-photo-crop";

describe("category photo crop drag bounds", () => {
  it.each([
    [0.5, 0],
    [1, 0],
    [1.5, 0.25],
    [2, 0.5],
    [3, 1],
  ])("uses the correct maximum offset at zoom %s", (zoom, expected) => {
    expect(maxCategoryPhotoOffset(zoom)).toBeCloseTo(expected);
  });

  it("does not permit movement when the image is not zoomed", () => {
    expect(clampCategoryPhotoOffset(0.5, 1)).toBe(0);
    expect(clampCategoryPhotoOffset(-0.5, 1)).toBe(0);
  });

  it("clamps both drag directions to the visible image bounds", () => {
    expect(clampCategoryPhotoOffset(9, 2)).toBe(0.5);
    expect(clampCategoryPhotoOffset(-9, 2)).toBe(-0.5);
    expect(clampCategoryPhotoOffset(0.2, 2)).toBe(0.2);
  });

  it("fails closed for non-finite inputs and bounds invalid zoom values", () => {
    expect(maxCategoryPhotoOffset(Number.NaN)).toBe(0);
    expect(maxCategoryPhotoOffset(Number.POSITIVE_INFINITY)).toBe(0);
    expect(maxCategoryPhotoOffset(0)).toBe(0);
    expect(maxCategoryPhotoOffset(10)).toBe(1);
    expect(maxCategoryPhotoOffset(0.1)).toBe(0);
    expect(clampCategoryPhotoOffset(Number.NaN, 3)).toBe(0);
    expect(clampCategoryPhotoOffset(1, 0.5)).toBe(0);
  });
});
