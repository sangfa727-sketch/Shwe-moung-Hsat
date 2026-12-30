import { describe, expect, it, vi } from "vitest";
import {
  CATEGORY_IMAGE_MAX_BYTES,
  uploadCategoryImage,
  validateCategoryImage,
} from "./category-image-storage.mjs";

const jpeg = () => Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
  0x49, 0x46, 0x00, 0x01,
]);

const storageEnv = {
  AWS_ACCESS_KEY_ID: "test-access-key",
  AWS_SECRET_ACCESS_KEY: "test-secret-key-not-real",
  AWS_REGION: "ap-southeast-1",
  AWS_ENDPOINT_URL_S3: "https://storage.example.test/",
};

describe("category image storage validation", () => {
  it("accepts matching JPEG, PNG and WebP signatures", () => {
    expect(validateCategoryImage("image/jpeg", jpeg())).toBe(true);
    expect(validateCategoryImage("image/png", Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
    ]))).toBe(true);
    expect(validateCategoryImage("image/webp", Buffer.from("RIFF0000WEBP"))).toBe(true);
  });

  it("rejects mismatched MIME types, forged signatures and invalid sizes", () => {
    expect(validateCategoryImage("image/png", jpeg())).toBe(false);
    expect(validateCategoryImage("image/jpeg", Buffer.alloc(16, 0))).toBe(false);
    expect(validateCategoryImage("image/gif", jpeg())).toBe(false);
    expect(validateCategoryImage("image/jpeg", Buffer.alloc(0))).toBe(false);
    expect(validateCategoryImage("image/jpeg", Buffer.alloc(CATEGORY_IMAGE_MAX_BYTES + 1))).toBe(false);
  });
});

describe("uploadCategoryImage", () => {
  it("sends a signed PUT to the fixed bucket and canonical category key", async () => {
    const fetchFn = vi.fn(async () => ({ ok: true }));
    const result = await uploadCategoryImage({
      contentType: "image/jpeg",
      bytes: jpeg(),
      env: storageEnv,
      fetchFn,
      id: "11111111-1111-4111-8111-111111111111",
      now: new Date("2026-12-30T00:00:00.000Z"),
    });

    expect(fetchFn).toHaveBeenCalledOnce();
    const [url, options] = fetchFn.mock.calls[0];
    expect(url.toString()).toBe(
      "https://storage.example.test/smh-category-images/categories/11111111-1111-4111-8111-111111111111.jpg",
    );
    expect(options.method).toBe("PUT");
    expect(options.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=test-access-key\//);
    expect(options.headers["content-type"]).toBe("image/jpeg");
    expect(options.body).toEqual(jpeg());
    expect(result).toMatchObject({
      photoUrl: url.toString(),
      objectKey: "categories/11111111-1111-4111-8111-111111111111.jpg",
      contentType: "image/jpeg",
      sizeBytes: jpeg().length,
    });
  });

  it("rejects invalid or non-HTTPS storage endpoints before making a request", async () => {
    const fetchFn = vi.fn();
    await expect(uploadCategoryImage({
      contentType: "image/jpeg", bytes: jpeg(), env: {
        ...storageEnv, AWS_ENDPOINT_URL_S3: "http://storage.example.test/",
      }, fetchFn,
    })).rejects.toThrow("Invalid category image storage endpoint");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("does not report success when object storage rejects the PUT", async () => {
    const fetchFn = vi.fn(async () => ({ ok: false, status: 403 }));
    await expect(uploadCategoryImage({
      contentType: "image/jpeg", bytes: jpeg(), env: storageEnv, fetchFn,
      id: "11111111-1111-4111-8111-111111111111",
    })).rejects.toThrow("Category image upload failed");
  });

  it("fails closed when storage configuration is incomplete", async () => {
    const fetchFn = vi.fn();
    await expect(uploadCategoryImage({
      contentType: "image/jpeg", bytes: jpeg(), env: {}, fetchFn,
    })).rejects.toThrow("Category image storage is not configured");
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
