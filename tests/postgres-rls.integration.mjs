import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "backend", "neon-function", "package.json"));
const { Client } = require("pg");
const connectionString = process.env.SMH_TEST_DATABASE_URL;
if (!connectionString) throw new Error("SMH_TEST_DATABASE_URL is required");

const schema = "smh_rls_integration_test";
const roles = [
  "smh_rls_test_owner",
  "smh_rls_test_tenant_a",
  "smh_rls_test_tenant_b",
  "smh_rls_test_runtime",
];
const client = new Client({
  connectionString,
  application_name: "smh-postgres-rls-integration-test",
});
let connected = false;

async function asRole(role, callback) {
  await client.query(`SET ROLE ${role}`);
  try {
    return await callback();
  } finally {
    await client.query("RESET ROLE");
  }
}

try {
  await client.connect();
  connected = true;

  // The CI database is ephemeral. Remove remnants from an interrupted prior attempt.
  await client.query("DROP SCHEMA IF EXISTS smh_rls_integration_test CASCADE");
  for (const role of roles) {
    await client.query(`DROP ROLE IF EXISTS ${role}`);
    await client.query(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`);
  }

  await client.query(`CREATE SCHEMA ${schema}`);
  await client.query(`GRANT USAGE ON SCHEMA ${schema} TO smh_rls_test_tenant_a, smh_rls_test_tenant_b, smh_rls_test_runtime`);
  await client.query(`
    CREATE TABLE ${schema}.tenant_records (
      id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      tenant_id text NOT NULL CHECK (tenant_id IN ('smh_rls_test_tenant_a', 'smh_rls_test_tenant_b')),
      payload text NOT NULL
    )
  `);
  await client.query(`
    INSERT INTO ${schema}.tenant_records(tenant_id, payload)
    VALUES ('smh_rls_test_tenant_a', 'A-private'), ('smh_rls_test_tenant_b', 'B-private')
  `);
  await client.query(`ALTER TABLE ${schema}.tenant_records OWNER TO smh_rls_test_owner`);
  await client.query(`ALTER TABLE ${schema}.tenant_records ENABLE ROW LEVEL SECURITY`);
  await client.query(`ALTER TABLE ${schema}.tenant_records FORCE ROW LEVEL SECURITY`);
  await client.query(`
    CREATE POLICY tenant_isolation ON ${schema}.tenant_records
    USING (tenant_id = current_user)
    WITH CHECK (tenant_id = current_user)
  `);
  await client.query(`
    GRANT SELECT, INSERT, UPDATE, DELETE ON ${schema}.tenant_records
    TO smh_rls_test_tenant_a, smh_rls_test_tenant_b, smh_rls_test_runtime
  `);
  await client.query(`GRANT USAGE, SELECT ON SEQUENCE ${schema}.tenant_records_id_seq TO smh_rls_test_tenant_a, smh_rls_test_tenant_b, smh_rls_test_runtime`);

  const pidBefore = await client.query("SELECT pg_backend_pid() AS pid");

  const aRows = await asRole("smh_rls_test_tenant_a", async () => {
    const result = await client.query(`SELECT tenant_id, payload FROM ${schema}.tenant_records ORDER BY id`);
    assert.deepEqual(result.rows, [{ tenant_id: "smh_rls_test_tenant_a", payload: "A-private" }]);

    const crossTenantUpdate = await client.query(
      `UPDATE ${schema}.tenant_records SET payload = 'tampered' WHERE tenant_id = $1 RETURNING id`,
      ["smh_rls_test_tenant_b"],
    );
    assert.equal(crossTenantUpdate.rowCount, 0);

    const crossTenantDelete = await client.query(
      `DELETE FROM ${schema}.tenant_records WHERE tenant_id = $1 RETURNING id`,
      ["smh_rls_test_tenant_b"],
    );
    assert.equal(crossTenantDelete.rowCount, 0);

    await assert.rejects(
      client.query(
        `INSERT INTO ${schema}.tenant_records(tenant_id, payload) VALUES ($1, $2)`,
        ["smh_rls_test_tenant_b", "forged"],
      ),
      (error) => error.code === "42501",
    );

    const ownInsert = await client.query(
      `INSERT INTO ${schema}.tenant_records(tenant_id, payload) VALUES (current_user, 'A-new') RETURNING id`,
    );
    assert.equal(ownInsert.rowCount, 1);
    return result.rows;
  });

  assert.equal(aRows.length, 1);

  const bRows = await asRole("smh_rls_test_tenant_b", async () => {
    const result = await client.query(`SELECT tenant_id, payload FROM ${schema}.tenant_records ORDER BY id`);
    assert.deepEqual(result.rows, [{ tenant_id: "smh_rls_test_tenant_b", payload: "B-private" }]);
    return result.rows;
  });
  assert.equal(bRows.length, 1);

  // A common application role has no tenant identity in this harness and must see no rows.
  await asRole("smh_rls_test_runtime", async () => {
    const result = await client.query(`SELECT id FROM ${schema}.tenant_records`);
    assert.equal(result.rowCount, 0);

    // A caller-controlled custom GUC is not an authenticated identity source.
    await client.query("SELECT pg_catalog.set_config('app.user_id', $1, false)", ["smh_rls_test_tenant_a"]);
    const spoofed = await client.query(`SELECT id FROM ${schema}.tenant_records`);
    assert.equal(spoofed.rowCount, 0);
    await client.query("RESET app.user_id");

    await client.query("BEGIN");
    await client.query("SET LOCAL row_security = off");
    await assert.rejects(
      client.query(`SELECT id FROM ${schema}.tenant_records`),
      (error) => error.code === "42501",
    );
    await client.query("ROLLBACK");
  });

  // The same physical backend is deliberately reused across A -> B -> A.
  const pidAfter = await client.query("SELECT pg_backend_pid() AS pid");
  assert.equal(pidAfter.rows[0].pid, pidBefore.rows[0].pid);
  await asRole("smh_rls_test_tenant_a", async () => {
    const result = await client.query(`SELECT count(*)::int AS count FROM ${schema}.tenant_records`);
    assert.equal(result.rows[0].count, 2);
  });

  // A transaction rollback must undo tenant-local writes.
  await client.query("BEGIN");
  await client.query("SET LOCAL ROLE smh_rls_test_tenant_a");
  await client.query(`INSERT INTO ${schema}.tenant_records(tenant_id, payload) VALUES (current_user, 'rolled-back')`);
  await client.query("ROLLBACK");
  await asRole("smh_rls_test_tenant_a", async () => {
    const result = await client.query(`SELECT count(*)::int AS count FROM ${schema}.tenant_records`);
    assert.equal(result.rows[0].count, 2);
  });

  const rls = await client.query(`
    SELECT c.relrowsecurity, c.relforcerowsecurity, r.rolbypassrls,
           pg_get_userbyid(c.relowner) AS table_owner
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_roles r ON r.rolname = 'smh_rls_test_runtime'
    WHERE n.nspname = $1 AND c.relname = 'tenant_records'
  `, [schema]);
  assert.equal(rls.rowCount, 1);
  assert.equal(rls.rows[0].relrowsecurity, true);
  assert.equal(rls.rows[0].relforcerowsecurity, true);
  assert.equal(rls.rows[0].rolbypassrls, false);
  assert.equal(rls.rows[0].table_owner, "smh_rls_test_owner");

  console.log("PostgreSQL RLS integration passed: forced RLS, tenant SELECT isolation, cross-tenant write denial, runtime default-deny, row_security bypass denial, physical connection reuse, and rollback.");
} finally {
  if (connected) {
    try {
      await client.query("ROLLBACK");
      await client.query("RESET ROLE");
    } catch {
      // Cleanup below is authoritative for this disposable CI database.
    }
    await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    for (const role of roles) {
      await client.query(`DROP OWNED BY ${role}`);
      await client.query(`DROP ROLE IF EXISTS ${role}`);
    }
    await client.end();
  }
}
