import assert from "node:assert/strict";
import { generateKeyPair, SignJWT } from "jose";
import pg from "pg";
import { createAuthenticator } from "./auth-utils.mjs";
import { inAuthenticatedTransaction } from "./authenticated-context.mjs";

const connectionString = process.env.SMH_TEST_DATABASE_URL;
if (!connectionString) throw new Error("SMH_TEST_DATABASE_URL is required");

const issuer = "https://smh-ci-auth.example.test";
const audience = "smh-ci-api";
const userA = "11111111-1111-4111-8111-111111111111";
const userB = "22222222-2222-4222-8222-222222222222";
const { publicKey, privateKey } = await generateKeyPair("EdDSA");
const { privateKey: attackerKey } = await generateKeyPair("EdDSA");
const authenticate = createAuthenticator({
  jwks: async () => publicKey,
  issuer,
  audience,
});

async function signedToken(subject, key = privateKey, options = {}) {
  const builder = new SignJWT({ name: "CI Test User" })
    .setProtectedHeader({ alg: "EdDSA" })
    .setSubject(subject)
    .setIssuedAt();
  if (options.issuer !== false) builder.setIssuer(options.issuer ?? issuer);
  if (options.audience !== false) builder.setAudience(options.audience ?? audience);
  if (options.exp !== false) builder.setExpirationTime(options.exp ?? "2m");
  return builder.sign(key);
}

async function verifiedUser(token) {
  return authenticate(new Request("https://smh-ci.example.test/v1/me", {
    headers: { authorization: `Bearer ${token}` },
  }));
}

const pool = new pg.Pool({
  connectionString,
  max: 1,
  idleTimeoutMillis: 10000,
  application_name: "smh-jwt-to-postgres-integration-test",
});

try {
  const tokenA = await signedToken(userA);
  const tokenB = await signedToken(userB);
  const actorA = await verifiedUser(tokenA);
  const actorB = await verifiedUser(tokenB);
  assert.equal(actorA.id, userA);
  assert.equal(actorB.id, userB);

  assert.equal(await verifiedUser(await signedToken(userA, attackerKey)), null, "untrusted signing key must fail");
  assert.equal(await verifiedUser(await signedToken(userA, privateKey, { audience: "other-api" })), null, "wrong audience must fail");
  assert.equal(await verifiedUser(await signedToken(userA, privateKey, { issuer: "https://wrong-issuer.example.test" })), null, "wrong issuer must fail");
  assert.equal(await verifiedUser(await signedToken(userA, privateKey, { exp: false })), null, "missing exp must fail");
  assert.equal(await verifiedUser(await signedToken("not-a-uuid")), null, "non-UUID subject must fail");

  const pidA = await inAuthenticatedTransaction(pool, actorA, async (client) => {
    const result = await client.query(`
      SELECT pg_backend_pid() AS pid,
             current_setting('request.jwt.claims', true) AS claims
    `);
    const claims = JSON.parse(result.rows[0].claims);
    assert.equal(claims.sub, userA);
    assert.equal(claims.iss, issuer);
    assert.equal(claims.aud, audience);
    assert.ok(Number.isSafeInteger(claims.exp));
    assert.deepEqual(Object.keys(claims).sort(), ["aud", "exp", "iss", "sub"]);
    return result.rows[0].pid;
  });

  const outsideA = await pool.query("SELECT pg_backend_pid() AS pid, current_setting('request.jwt.claims', true) AS claims");
  assert.equal(outsideA.rows[0].pid, pidA);
  assert.ok(!String(outsideA.rows[0].claims ?? "").includes(userA), "committed transaction context must not leak");

  await assert.rejects(
    inAuthenticatedTransaction(pool, actorA, async () => {
      throw new Error("intentional JWT context rollback");
    }),
    /intentional JWT context rollback/,
  );

  const pidB = await inAuthenticatedTransaction(pool, actorB, async (client) => {
    const result = await client.query(`
      SELECT pg_backend_pid() AS pid,
             current_setting('request.jwt.claims', true) AS claims
    `);
    const claims = JSON.parse(result.rows[0].claims);
    assert.equal(claims.sub, userB);
    assert.ok(!result.rows[0].claims.includes(userA), "User A context must not leak into User B");
    return result.rows[0].pid;
  });
  assert.equal(pidB, pidA, "pool size one must reuse the same physical backend");

  const outsideB = await pool.query("SELECT current_setting('request.jwt.claims', true) AS claims");
  assert.ok(!String(outsideB.rows[0].claims ?? "").includes(userB), "context must not leak after commit");

  console.log("JWT-to-PostgreSQL integration passed: real EdDSA signature/issuer/audience/expiry/UUID validation, minimal claims propagation, transaction-local cleanup, rollback, and A → B reuse on one physical backend.");
} finally {
  await pool.end();
}
