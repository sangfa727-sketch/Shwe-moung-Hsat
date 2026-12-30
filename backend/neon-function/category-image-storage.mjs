import { createHash, createHmac, randomUUID } from "node:crypto";

export const CATEGORY_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const BUCKET = "smh-category-images";
const TYPES = new Map([
  ["image/jpeg", { ext: "jpg", magic: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff }],
  ["image/png", { ext: "png", magic: (b) => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a }],
  ["image/webp", { ext: "webp", magic: (b) => b.length >= 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP" }],
]);
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const hmac = (key, value) => createHmac("sha256", key).update(value).digest();
const encodePath = (value) => value.split("/").map((part) => encodeURIComponent(part).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())).join("/");

export function validateCategoryImage(contentType, bytes) {
  const type = TYPES.get(contentType);
  if (!type || !Buffer.isBuffer(bytes) || bytes.length < 12 || bytes.length > CATEGORY_IMAGE_MAX_BYTES) return false;
  return type.magic(bytes);
}

export async function uploadCategoryImage({ contentType, bytes, env = process.env, fetchFn = fetch, id = randomUUID(), now = new Date() }) {
  const type = TYPES.get(contentType);
  if (!type || !validateCategoryImage(contentType, bytes)) throw new Error("Invalid category image");
  const accessKey = env.AWS_ACCESS_KEY_ID;
  const secretKey = env.AWS_SECRET_ACCESS_KEY;
  const region = env.AWS_REGION;
  const endpoint = env.AWS_ENDPOINT_URL_S3;
  if (!accessKey || !secretKey || !region || !endpoint) throw new Error("Category image storage is not configured");
  const base = new URL(endpoint);
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
    throw new Error("Invalid category image storage endpoint");
  }
  const key = `categories/${id}.${type.ext}`;
  const canonicalUri = `/${BUCKET}/${encodePath(key)}`;
  const url = new URL(base.origin + canonicalUri);
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = amzDate.slice(0, 8);
  const payloadHash = sha256(bytes);
  const headers = [
    ["content-type", contentType],
    ["host", url.host],
    ["x-amz-content-sha256", payloadHash],
    ["x-amz-date", amzDate],
    ["cache-control", "public, max-age=31536000, immutable"],
  ].sort(([a], [b]) => a.localeCompare(b));
  const canonicalHeaders = headers.map(([k, v]) => `${k}:${v}\n`).join("");
  const signedHeaders = headers.map(([k]) => k).join(";");
  const canonicalRequest = ["PUT", canonicalUri, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = `${date}/${region}/s3/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonicalRequest)].join("\n");
  const kDate = hmac(`AWS4${secretKey}`, date);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");
  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  const response = await fetchFn(url, {
    method: "PUT",
    headers: Object.fromEntries([...headers, ["authorization", authorization]]),
    body: bytes,
  });
  if (!response.ok) throw new Error("Category image upload failed");
  return { photoUrl: url.toString(), objectKey: key, contentType, sizeBytes: bytes.length };
}
