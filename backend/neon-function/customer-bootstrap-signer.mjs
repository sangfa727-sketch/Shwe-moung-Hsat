import { createHmac, randomUUID } from "node:crypto";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const KEY_ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
const MAX_TTL_SECONDS = 30;
const MAX_TOKEN_BYTES = 4096;

function decodeSecret(secret) {
  if (typeof secret !== "string" || !/^[A-Za-z0-9_-]+$/.test(secret)) {
    throw new Error("Customer bootstrap key must be canonical base64url");
  }
  const key = Buffer.from(secret, "base64url");
  if (key.length < 32 || key.toString("base64url") !== secret) {
    throw new Error("Customer bootstrap key must contain at least 256 bits");
  }
  return key;
}

function assertField(value, name) {
  if (typeof value !== "string" || value.length < 1 || value.length > 512
    || /[\\r\\n\\0]/.test(value)) {
    throw new Error("Invalid customer bootstrap " + name);
  }
}

export function createCustomerBootstrapSigner({
  keyId, secret, issuer, audience, ttlSeconds = MAX_TTL_SECONDS,
  now = () => Math.floor(Date.now() / 1000), nonce = randomUUID,
}) {
  if (typeof keyId !== "string" || !KEY_ID_PATTERN.test(keyId)) {
    throw new Error("Invalid customer bootstrap key ID");
  }
  assertField(issuer, "issuer");
  assertField(audience, "audience");
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > MAX_TTL_SECONDS) {
    throw new Error("Customer bootstrap lifetime must be between 1 and 30 seconds");
  }
  const key = decodeSecret(secret);

  return function signCustomerBootstrap({ subject, jwtExpiresAt }) {
    if (typeof subject !== "string" || !UUID_PATTERN.test(subject)) {
      throw new Error("Invalid customer bootstrap subject");
    }
    if (!Number.isSafeInteger(jwtExpiresAt) || jwtExpiresAt <= 0) {
      throw new Error("Verified JWT expiry is required");
    }
    const issuedAt = now();
    if (!Number.isSafeInteger(issuedAt) || issuedAt < 0 || issuedAt >= jwtExpiresAt) {
      throw new Error("Verified JWT is expired or has an invalid clock");
    }
    const expiresAt = Math.min(issuedAt + ttlSeconds, jwtExpiresAt);
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= issuedAt || expiresAt > jwtExpiresAt) {
      throw new Error("Customer bootstrap expiry exceeds verified JWT expiry");
    }
    const jti = nonce();
    if (typeof jti !== "string" || !UUID_PATTERN.test(jti)) {
      throw new Error("Invalid customer bootstrap token ID");
    }

    const payload = [
      "SMH-ROLE-BOOTSTRAP-V1", keyId, "customer_bootstrap",
      subject.toLowerCase(), issuer, audience, String(issuedAt),
      String(expiresAt), jti.toLowerCase(),
    ].join("\\n");
    const payloadSegment = Buffer.from(payload, "utf8").toString("base64url");
    const signingInput = "v1." + keyId + "." + payloadSegment;
    const signature = createHmac("sha256", key).update(signingInput, "utf8").digest("base64url");
    const token = signingInput + "." + signature;
    if (Buffer.byteLength(token, "utf8") > MAX_TOKEN_BYTES) {
      throw new Error("Customer bootstrap token exceeds the database limit");
    }
    return token;
  };
}

export function createCustomerBootstrapSignerFromEnv({
  env = process.env, issuer, audience = issuer, now, nonce,
} = {}) {
  return createCustomerBootstrapSigner({
    keyId: env.CUSTOMER_BOOTSTRAP_KEY_ID,
    secret: env.CUSTOMER_BOOTSTRAP_HMAC_KEY,
    issuer, audience, now, nonce,
  });
}
