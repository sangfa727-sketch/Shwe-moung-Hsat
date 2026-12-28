import test from "node:test";
import assert from "node:assert/strict";
import { uploadCategoryImage, validateCategoryImage, CATEGORY_IMAGE_MAX_BYTES } from "../backend/neon-function/category-image-storage.mjs";

const jpeg = Buffer.from([0xff,0xd8,0xff,0x00,0x01,0x02,0x03,0x04,0x05,0x06,0x07,0x08]);
const env = {
  AWS_ACCESS_KEY_ID: "test-access",
  AWS_SECRET_ACCESS_KEY: "test-secret",
  AWS_REGION: "ap-southeast-1",
  AWS_ENDPOINT_URL_S3: "https://example.storage.neon.tech",
};

test("accepts only supported image signatures and bounded payloads", () => {
  assert.equal(validateCategoryImage("image/jpeg", jpeg), true);
  assert.equal(validateCategoryImage("image/png", jpeg), false);
  assert.equal(validateCategoryImage("image/svg+xml", jpeg), false);
  assert.equal(validateCategoryImage("image/jpeg", Buffer.alloc(CATEGORY_IMAGE_MAX_BYTES + 1)), false);
});

test("signs and uploads a generated, non-user-controlled object key", async () => {
  let captured;
  const result = await uploadCategoryImage({
    contentType: "image/jpeg", bytes: jpeg, env, id: "123e4567-e89b-42d3-a456-426614174000",
    now: new Date("2026-12-28T12:00:00.000Z"),
    fetchFn: async (url, init) => {
      captured = { url: String(url), init };
      return new Response(null, { status: 200 });
    },
  });
  assert.equal(result.objectKey, "categories/123e4567-e89b-42d3-a456-426614174000.jpg");
  assert.equal(result.photoUrl, "https://example.storage.neon.tech/smh-category-images/categories/123e4567-e89b-42d3-a456-426614174000.jpg");
  assert.equal(captured.init.method, "PUT");
  assert.match(captured.init.headers.authorization, /^AWS4-HMAC-SHA256 /);
  assert.equal(captured.init.headers["content-type"], "image/jpeg");
});

test("rejects invalid image bytes without making a storage request", async () => {
  let called = false;
  await assert.rejects(uploadCategoryImage({
    contentType: "image/jpeg", bytes: Buffer.from("not an image"), env,
    fetchFn: async () => { called = true; return new Response(null, { status: 200 }); },
  }), /Invalid category image/);
  assert.equal(called, false);
});
