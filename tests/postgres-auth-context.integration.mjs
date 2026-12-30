import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inAuthenticatedTransaction } from "../backend/neon-function/authenticated-context.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "backend", "neon-function", "package.json"));
const { Pool } = require("pg");
const connectionString = process.env.SMH_TEST_DATABASE_URL;
if (!connectionString) throw new Error("SMH_TEST_DATABASE_URL is required");

const pool = new Pool({
  connectionString,
  max: 1,
  idleTimeoutMillis: 10000,
  application_name: "smh-authenticated-context-postgres-integration-test",
});
const now = Math.floor(Date.now() / 1000);
const userAId = "11111111-1111-4111-8111-111111111111";
const userBId = "22222222-2222-4222-8222-222222222222";
const makeUser = (id, exp = now + 120) => ({
  id,
  jwtClaims: { sub: id, iss: "https://auth.integration.test", aud: "smh-postgres-integration", exp },
});

try {
  const a = await inAuthenticatedTransaction(pool, makeUser(userAId), async (client) => {
    const result = await client.query(`
      SELECT pg_backend_pid() AS pid,
             current_setting('request.jwt.claims', true) AS claims,
             current_setting('transaction_isolation') AS isolation
    `);
    const claims = JSON.parse(result.rows[0].claims);
    assert.equal(claims.sub, userAId);
    assert.equal(claims.iss, "https://auth.integration.test");
    assert.equal(claims.aud, "smh-postgres-integration");
    assert.equal(claims.exp, now + 120);
    assert.equal(result.rows[0].isolation, "read committed");
    return result.rows[0].pid;
  });

  const outsideA = await pool.query(`
    SELECT pg_backend_pid() AS pid,
           current_setting('request.jwt.claims', true) AS claims
  `);
  assert.equal(outsideA.rows[0].pid, a);
  assert.ok(!String(outsideA.rows[0].claims ?? "").includes(userAId));

  await assert.rejects(
    inAuthenticatedTransaction(pool, makeUser(userAId), async () => {
      throw new Error("intentional integration rollback");
    }),
    /intentional integration rollback/,
  );

  const b = await inAuthenticatedTransaction(pool, makeUser(userBId), async (client) => {
    const result = await client.query(`
      SELECT pg_backend_pid() AS pid,
             current_setting('request.jwt.claims', true) AS claims
    `);
    const claims = JSON.parse(result.rows[0].claims);
    assert.equal(claims.sub, userBId);
    assert.ok(!result.rows[0].claims.includes(userAId));
    return result.rows[0].pid;
  });
  assert.equal(b, a, "pool max=1 must reuse the same physical PostgreSQL backend");

  const outsideB = await pool.query("SELECT current_setting('request.jwt.claims', true) AS claims");
  assert.ok(!String(outsideB.rows[0].claims ?? "").includes(userBId));

  await assert.rejects(
    inAuthenticatedTransaction(pool, makeUser(userAId, now - 1), async () => "must not run"),
    /Invalid verified JWT claims/,
  );
  await assert.rejects(
    inAuthenticatedTransaction(pool, { id: userAId, jwtClaims: { sub: userAId, iss: "https://auth.integration.test", aud: "smh-postgres-integration" } }, async () => "must not run"),
    /Invalid verified JWT claims/,
  );

  console.log("Authenticated PostgreSQL context integration passed: verified subject propagation on the transaction client, transaction-local cleanup after commit and rollback, A → B reuse on the same backend, and expired/missing-exp rejection.");
} finally {
  await pool.end();
}
