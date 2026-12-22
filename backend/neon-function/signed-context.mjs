import { createHmac, randomUUID } from "node:crypto";
import { inTransaction } from "./http-utils.mjs";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const KEY_ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
const AUDIENCE_PATTERN = /^[A-Za-z0-9._:-]{1,160}$/;
const MAX_TTL_SECONDS = 60;

function decodeSecret(secret) {
  if (typeof secret !== "string" || !/^[A-Za-z0-9_-]+$/.test(secret)) {
    throw new Error("RLS context signing key must be base64url");
  }
  const bytes = Buffer.from(secret, "base64url");
  if (bytes.length < 32 || bytes.toString("base64url") !== secret) {
    throw new Error("RLS context signing key must contain at least 256 bits");
  }
  return bytes;
}

export function createContextSigner({
  keyId,
  secret,
  audience,
  ttlSeconds = 45,
  now = () => Math.floor(Date.now() / 1000),
  nonce = randomUUID,
}) {
  if (typeof keyId !== "string" || !KEY_ID_PATTERN.test(keyId)) {
    throw new Error("Invalid RLS context key ID");
  }
  if (typeof audience !== "string" || !AUDIENCE_PATTERN.test(audience)) {
    throw new Error("Invalid RLS context audience");
  }
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > MAX_TTL_SECONDS) {
    throw new Error("RLS context lifetime must be between 1 and 60 seconds");
  }
  const key = decodeSecret(secret);

  return function signContext(subject) {
    if (typeof subject !== "string" || !UUID_PATTERN.test(subject)) {
      throw new Error("Invalid RLS context subject");
    }
    const issuedAt = now();
    if (!Number.isSafeInteger(issuedAt) || issuedAt < 0) {
      throw new Error("Invalid RLS context clock");
    }
    const expiresAt = issuedAt + ttlSeconds;
    if (!Number.isSafeInteger(expiresAt)) {
      throw new Error("Invalid RLS context expiry");
    }
    const requestNonce = nonce();
    if (typeof requestNonce !== "string" || !UUID_PATTERN.test(requestNonce)) {
      throw new Error("Invalid RLS context nonce");
    }

    // The payload is a fixed-order JSON array. The restricted audience alphabet
    // keeps its JSON representation unambiguous for the database verifier.
    const payload = Buffer.from(JSON.stringify([
      1, subject.toLowerCase(), issuedAt, expiresAt, audience, requestNonce.toLowerCase(),
    ]), "utf8").toString("base64url");
    const signingInput = `v1.${keyId}.${payload}`;
    const signature = createHmac("sha256", key).update(signingInput, "utf8").digest("base64url");
    return `${signingInput}.${signature}`;
  };
}

/**
 * Transaction-local transport for a signed identity envelope.
 *
 * Do not use this helper to authorize data until the database-side verifier
 * and RLS policies are installed and independently tested. The GUC itself
 * is forgeable by a SQL-capable role and is never an identity proof.
 */
export async function inSignedContextTransaction(pool, {
  subject,
  signContext,
}, callback) {
  if (typeof signContext !== "function" || typeof callback !== "function") {
    throw new Error("Signed context transaction configuration is required");
  }
  const envelope = signContext(subject);
  if (typeof envelope !== "string" || envelope.length > 2048) {
    throw new Error("Invalid signed context envelope");
  }
  return inTransaction(pool, async (client) => {
    await client.query(
      "SELECT pg_catalog.set_config('app.signed_context', $1, true)",
      [envelope],
    );
    return callback(client);
  });
}
