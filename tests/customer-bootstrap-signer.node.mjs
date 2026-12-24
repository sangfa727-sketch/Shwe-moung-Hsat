import test from "node:test";
import assert from "node:assert/strict";
import {
  createCustomerBootstrapSigner,
  createCustomerBootstrapSignerFromEnv,
} from "../backend/neon-function/customer-bootstrap-signer.mjs";

const subject = "123e4567-e89b-42d3-a456-426614174000";
const jti = "123e4567-e89b-42d3-a456-426614174001";
const secret = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
const origin = "https://auth.example.test";
const vector = "v1.bootstrap_2026.U01ILVJPTEUtQk9PVFNUUkFQLVYxCmJvb3RzdHJhcF8yMDI2CmN1c3RvbWVyX2Jvb3RzdHJhcAoxMjNlNDU2Ny1lODliLTQyZDMtYTQ1Ni00MjY2MTQxNzQwMDAKaHR0cHM6Ly9hdXRoLmV4YW1wbGUudGVzdApodHRwczovL2F1dGguZXhhbXBsZS50ZXN0CjE4MDAwMDAwMDAKMTgwMDAwMDAzMAoxMjNlNDU2Ny1lODliLTQyZDMtYTQ1Ni00MjY2MTQxNzQwMDE.vV6_cEB8a7lDGZYT-Gr93QWL6cEusoWTIZ9xuQYdeqg";

function signer(overrides = {}) {
  return createCustomerBootstrapSigner({
    keyId: "bootstrap_2026", secret, issuer: origin, audience: origin,
    now: () => 1_800_000_000, nonce: () => jti, ...overrides,
  });
}

test("matches the canonical PostgreSQL HMAC test vector", () => {
  assert.equal(signer()({ subject, jwtExpiresAt: 1_800_000_030 }), vector);
});

test("caps token expiry at the verified JWT expiry", () => {
  const token = signer()({ subject, jwtExpiresAt: 1_800_000_007 });
  const payload = Buffer.from(token.split(".")[2], "base64url").toString("utf8").split("\n");
  assert.equal(payload[7], "1800000007");
});

test("rejects a JWT exp at or before the signer clock", () => {
  assert.throws(() => signer()({ subject, jwtExpiresAt: 1_800_000_000 }), /expired/);
  assert.throws(() => signer()({ subject, jwtExpiresAt: 1_799_999_999 }), /expired|clock/);
});

test("rejects malformed subject and token IDs", () => {
  assert.throws(() => signer()({ subject: subject.toUpperCase(), jwtExpiresAt: 1_800_000_030 }), /subject/);
  assert.throws(() => signer({ nonce: () => "not-a-uuid" })({ subject, jwtExpiresAt: 1_800_000_030 }), /token ID/);
});

test("rejects weak, noncanonical, and malformed signing keys", () => {
  for (const value of ["", "short", "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh9=", "***"]) {
    assert.throws(() => signer({ secret: value }));
  }
});

test("rejects invalid key IDs, line injection, and TTL outside database contract", () => {
  assert.throws(() => signer({ keyId: "bad.key" }));
  assert.throws(() => signer({ issuer: origin + "\nattacker" }));
  assert.throws(() => signer({ ttlSeconds: 31 }));
  assert.throws(() => signer({ ttlSeconds: 0 }));
});

test("requires safe integer JWT expiry and clock", () => {
  assert.throws(() => signer()({ subject, jwtExpiresAt: Number.MAX_SAFE_INTEGER + 1 }));
  assert.throws(() => signer({ now: () => Number.MAX_SAFE_INTEGER + 1 })({
    subject, jwtExpiresAt: Number.MAX_SAFE_INTEGER + 2,
  }));
});

test("environment factory reads the dedicated bootstrap key settings", () => {
  const sign = createCustomerBootstrapSignerFromEnv({
    env: { CUSTOMER_BOOTSTRAP_KEY_ID: "bootstrap_2026", CUSTOMER_BOOTSTRAP_HMAC_KEY: secret },
    issuer: origin, now: () => 1_800_000_000, nonce: () => jti,
  });
  assert.equal(sign({ subject, jwtExpiresAt: 1_800_000_030 }), vector);
});
