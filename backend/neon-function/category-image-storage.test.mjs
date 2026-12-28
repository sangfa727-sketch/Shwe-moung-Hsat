import { describe, expect, it, vi } from "vitest";
import { CATEGORY_IMAGE_MAX_BYTES, uploadCategoryImage, validateCategoryImage } from "./category-image-storage.mjs";

const ENV = {
  AWS_ACCESS_KEY_ID: "test-access",
  AWS_SECRET_ACCESS_KEY: "test-secret",
  AWS_REGION: "ap-southeast-1",
  AWS_ENDPOINT_URL_S3: "https://storage.example.test/",
};
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

describe("category image validation", () => {
  it("accepts PNG/JPEG/WebP only when the magic bytes match the declared MIME", () => {
    expect(validateCategoryImage("image/png", PNG)).toBe(true);
    expect(validateCategoryImage("image/jpeg", Buffer.from([0xff, 0xd8, 0xff, ...new Array(9).fill(0)]))).toBe(true);
    expect(validateCategoryImage("image/webp", Buffer.from("RIFF0000WEBP"))).toBe(true);
    expect(validateCategoryImage("image/jpeg", PNG)).toBe(false);
    expect(validateCategoryImage("image/svg+xml", PNG)).toBe(false);
    expect(validateCategoryImage("image/png", Buffer.from([1, 2, 3]))).toBe(false);
  });

  it("enforces the exact maximum size", () => {
    expect(CATEGORY_IMAGE_MAX_BYTES).toBe(5 * 1024 * 1024);
    expect(validateCategoryImage("image/png", Buffer.concat([PNG, Buffer.alloc(CATEGORY_IMAGE_MAX_BYTES - PNG.length)]))).toBe(true);
    expect(validateCategoryImage("image/png", Buffer.concat([PNG, Buffer.alloc(CATEGORY_IMAGE_MAX_BYTES - PNG.length + 1)]))).toBe(false);
  });
});

describe("category image storage signer", () => {
  it("sends a path-style S3 PUT with a deterministic SigV4 signature", async () => {
    const fetchFn = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    const result = await uploadCategoryImage({
      contentType: "image/png", bytes: PNG, env: ENV, fetchFn,
      id: "11111111-1111-4111-8111-111111111111",
      now: new Date("2026-12-28T00:00:00.000Z"),
    });
    expect(result).toMatchObject({
      photoUrl: "https://storage.example.test/smh-category-images/categories/11111111-1111-4111-8111-111111111111.png",
      objectKey: "categories/11111111-1111-4111-8111-111111111111.png",
      contentType: "image/png", sizeBytes: PNG.length,
    });
    const [url, init] = fetchFn.mock.calls[0];
    expect(String(url)).toBe(result.photoUrl);
    expect(init.method).toBe("PUT");
    expect(init.body).toEqual(PNG);
    expect(init.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=test-access\//);
    expect(init.headers["x-amz-content-sha256"]).toMatch(/^[a-f0-9]{64}$/);
    expect(init.headers["content-type"]).toBe("image/png");
  });

  it("fails closed for invalid endpoints, missing configuration, and upstream errors", async () => {
    await expect(uploadCategoryImage({ contentType: "image/png", bytes: PNG, env: { ...ENV, AWS_ENDPOINT_URL_S3: "http://storage.example.test/" } }))
      .rejects.toThrow("Invalid category image storage endpoint");
    await expect(uploadCategoryImage({ contentType: "image/png", bytes: PNG, env: {} }))
      .rejects.toThrow("Category image storage is not configured");
    await expect(uploadCategoryImage({
      contentType: "image/png", bytes: PNG, env: ENV,
      fetchFn: vi.fn().mockResolvedValue({ ok: false, status: 403 }),
    })).rejects.toThrow("Category image upload failed");
  });
});
