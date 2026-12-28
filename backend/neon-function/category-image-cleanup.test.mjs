import { describe, expect, it } from "vitest";
import { CATEGORY_IMAGE_CLEANUP_MIN_GRACE_MS, planOrphanCategoryImages } from "./category-image-cleanup.mjs";

const endpoint = "https://storage.example.test/";
const now = new Date("2026-12-28T12:00:00.000Z");
const key = "categories/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png";
const url = `https://storage.example.test/smh-category-images/${key}`;
const old = "2026-12-20T12:00:00.000Z";

describe("category image orphan cleanup planner", () => {
  it("plans only old, valid, unreferenced category objects", () => {
    const result = planOrphanCategoryImages({
      objects: [
        { key, lastModified: old, sizeBytes: 123 },
        { key: "categories/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.webp", lastModified: old, sizeBytes: 456 },
        { key: "categories/cccccccc-cccc-4ccc-8ccc-cccccccccccc.jpg", lastModified: "2026-12-28T11:00:00.000Z", sizeBytes: 9 },
        { key: "other/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png", lastModified: old, sizeBytes: 1 },
        { key: "categories/not-a-uuid.png", lastModified: old, sizeBytes: 1 },
      ],
      referencedPhotoUrls: new Set([url]), endpoint, now,
    });
    expect(result).toEqual([{
      key: "categories/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.webp",
      lastModified: old, sizeBytes: 456,
    }]);
  });

  it("fails closed for malformed references and future-dated objects", () => {
    const result = planOrphanCategoryImages({
      objects: [
        { key, lastModified: old, sizeBytes: 123 },
        { key: "categories/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.webp", lastModified: "2027-01-01T00:00:00.000Z", sizeBytes: 2 },
      ],
      referencedPhotoUrls: new Set(["http://storage.example.test/smh-category-images/../private", "not a URL"]),
      endpoint, now,
    });
    expect(result).toHaveLength(1);
    expect(result[0].key).toBe(key);
  });

  it("deduplicates repeated object-list entries by canonical key", () => {
    const result = planOrphanCategoryImages({
      objects: [
        { key, lastModified: old, sizeBytes: 123 },
        { key, lastModified: old, sizeBytes: 123 },
      ],
      referencedPhotoUrls: new Set(), endpoint, now,
    });
    expect(result).toEqual([{ key, lastModified: old, sizeBytes: 123 }]);
  });

  it("does not match encoded traversal or non-category object references", () => {
    const result = planOrphanCategoryImages({
      objects: [{ key, lastModified: old, sizeBytes: 123 }],
      referencedPhotoUrls: new Set([
        "https://storage.example.test/smh-category-images/categories%2Faaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png",
        "https://storage.example.test/smh-category-images/categories/..%2Fprivate",
      ]),
      endpoint, now,
    });
    expect(result).toHaveLength(1);
    expect(result[0].key).toBe(key);
  });

  it("rejects unsafe storage endpoint configuration", () => {
    for (const unsafeEndpoint of [
      "http://storage.example.test/",
      "https://user:pass@storage.example.test/",
      "https://storage.example.test/prefix",
      "https://storage.example.test/?signed=1",
    ]) {
      expect(() => planOrphanCategoryImages({
        objects: [{ key, lastModified: old, sizeBytes: 1 }],
        referencedPhotoUrls: new Set(), endpoint: unsafeEndpoint, now,
      })).toThrow(/Invalid cleanup storage endpoint/);
    }
  });

  it("rejects grace periods shorter than 24 hours", () => {
    expect(() => planOrphanCategoryImages({
      objects: [], referencedPhotoUrls: new Set(), endpoint, now,
      graceMs: CATEGORY_IMAGE_CLEANUP_MIN_GRACE_MS - 1,
    })).toThrow(/at least 24 hours/);
  });

  it("rejects invalid planner inputs instead of returning deletion candidates", () => {
    expect(() => planOrphanCategoryImages({ objects: {}, referencedPhotoUrls: new Set(), endpoint, now })).toThrow();
    expect(() => planOrphanCategoryImages({ objects: [], referencedPhotoUrls: [], endpoint, now })).toThrow();
    expect(() => planOrphanCategoryImages({ objects: [], referencedPhotoUrls: new Set(), endpoint: "", now })).toThrow();
  });
});
