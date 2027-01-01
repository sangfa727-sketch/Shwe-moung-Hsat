import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "backend", "neon-function", "package.json"));
const { Client } = require("pg");
const connectionString = process.env.SMH_TEST_DATABASE_URL;
if (!connectionString) throw new Error("SMH_TEST_DATABASE_URL is required");

// This test creates roles, a schema, and public tables. Fail closed unless the
// target is the dedicated local PostgreSQL service provisioned by GitHub Actions.
const testDatabaseUrl = new URL(connectionString);
if (
  !["localhost", "127.0.0.1", "::1", "[::1]"].includes(testDatabaseUrl.hostname)
  || testDatabaseUrl.pathname !== "/shwe_mong_hsat_test"
  || (testDatabaseUrl.port && testDatabaseUrl.port !== "5432")
) {
  throw new Error("Refusing migration status integration test outside the dedicated local test database");
}

const client = new Client({ connectionString, application_name: "smh-migration-status-integration-test" });
await client.connect();
try {
  // This runs only against the disposable PostgreSQL service created by CI.
  // Use a non-superuser CREATEROLE executor to reproduce Neon/PostgreSQL 16+
  // automatic ADMIN membership: the bootstrap superuser's grant is expected
  // to remain, while the executor's temporary SET-capable grant must be revoked.
  await client.query("CREATE ROLE smh_api_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS");
  await client.query("CREATE ROLE smh_migration_executor LOGIN NOSUPERUSER NOCREATEDB CREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS");
  await client.query("CREATE SCHEMA private AUTHORIZATION smh_migration_executor");
  await client.query("GRANT USAGE ON SCHEMA private TO smh_api_runtime");
  await client.query(`
    CREATE TABLE public.schema_migrations (
      version integer PRIMARY KEY,
      name text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now(),
      checksum_sha256 text
    )
  `);
  await client.query("ALTER TABLE public.schema_migrations OWNER TO smh_migration_executor");
  await client.query(`
    INSERT INTO public.schema_migrations(version, name, checksum_sha256)
    VALUES
      (1, 'core_schema', repeat('a', 64)),
      (2, 'migration_checksums', NULL)
  `);

  const migration = await readFile(path.join(root, "db/migrations/0015_migration_status_read_function.sql"), "utf8");
  await client.query("SET SESSION AUTHORIZATION smh_migration_executor");
  try {
    await client.query(migration);
  } finally {
    await client.query("RESET SESSION AUTHORIZATION");
  }

  // PostgreSQL 16+ creates an unavoidable bootstrap-superuser ADMIN-only
  // membership when a CREATEROLE role creates a role. The migration's own
  // temporary grant must be gone: only the bootstrap grant may remain, with
  // no INHERIT or SET capability for the executor.
  const executorMembership = await client.query(`
    SELECT grantor.rolname AS grantor, grantor.rolsuper,
           m.admin_option, m.inherit_option, m.set_option
    FROM pg_auth_members m
    JOIN pg_roles granted_role ON granted_role.oid = m.roleid
    JOIN pg_roles member_role ON member_role.oid = m.member
    JOIN pg_roles grantor ON grantor.oid = m.grantor
    WHERE granted_role.rolname = 'smh_migration_status_reader'
      AND member_role.rolname = 'smh_migration_executor'
  `);
  assert.equal(executorMembership.rowCount, 1, "only the bootstrap ADMIN-only membership should remain");
  assert.equal(executorMembership.rows[0].rolsuper, true, "remaining membership must be granted by the bootstrap superuser");
  assert.equal(executorMembership.rows[0].admin_option, true);
  assert.equal(executorMembership.rows[0].inherit_option, false);
  assert.equal(executorMembership.rows[0].set_option, false);

  const ownership = await client.query(`
    SELECT r.rolname AS owner, p.prosecdef, p.provolatile, p.proconfig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    JOIN pg_roles r ON r.oid = p.proowner
    WHERE n.nspname = 'private' AND p.proname = 'get_migration_status'
  `);
  assert.equal(ownership.rowCount, 1);
  assert.equal(ownership.rows[0].owner, "smh_migration_status_reader");
  assert.equal(ownership.rows[0].prosecdef, true);
  assert.equal(ownership.rows[0].provolatile, "s");
  assert.deepEqual(ownership.rows[0].proconfig, ["search_path=pg_catalog, pg_temp"]);

  const role = await client.query(`
    SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolinherit, rolreplication, rolbypassrls
    FROM pg_roles WHERE rolname = 'smh_migration_status_reader'
  `);
  assert.deepEqual(role.rows[0], {
    rolcanlogin: false, rolsuper: false, rolcreatedb: false, rolcreaterole: false,
    rolinherit: false, rolreplication: false, rolbypassrls: false,
  });

  const acl = await client.query(`
    SELECT
      has_function_privilege('smh_api_runtime', 'private.get_migration_status()', 'EXECUTE') AS runtime_execute,
      NOT EXISTS (
        SELECT 1 FROM pg_proc p
        CROSS JOIN LATERAL aclexplode(p.proacl) a
        WHERE p.oid = 'private.get_migration_status()'::regprocedure AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'
      ) AS public_execute_revoked,
      has_table_privilege('smh_api_runtime', 'public.schema_migrations', 'SELECT') AS runtime_table_select,
      has_table_privilege('smh_migration_status_reader', 'public.schema_migrations', 'SELECT') AS owner_table_select,
      has_schema_privilege('smh_migration_status_reader', 'private', 'CREATE') AS owner_schema_create
  `);
  assert.deepEqual(acl.rows[0], {
    runtime_execute: true, public_execute_revoked: true, runtime_table_select: false,
    owner_table_select: true, owner_schema_create: false,
  });

  await client.query("SET ROLE smh_api_runtime");
  const result = await client.query("SELECT private.get_migration_status() AS status");
  const status = result.rows[0].status;
  assert.equal(status.latestVersion, 15);
  assert.deepEqual(status.migrations.map(({ version, name, checksumPresent }) => ({ version, name, checksumPresent })), [
    { version: 1, name: "core_schema", checksumPresent: true },
    { version: 2, name: "migration_checksums", checksumPresent: false },
    { version: 15, name: "migration_status_read_function", checksumPresent: false },
  ]);
  assert.equal(typeof status.migrations[0].appliedAt, "string");
  await assert.rejects(
    client.query("SELECT version FROM public.schema_migrations"),
    (error) => error.code === "42501",
  );
  await client.query("RESET ROLE");

  const history = await client.query("SELECT version, name FROM public.schema_migrations ORDER BY version");
  assert.deepEqual(history.rows, [
    { version: 1, name: "core_schema" },
    { version: 2, name: "migration_checksums" },
    { version: 15, name: "migration_status_read_function" },
  ]);
  console.log("Migration 0015 PostgreSQL integration test passed: apply, SECURITY DEFINER owner, fixed search_path, least-privilege ACL, runtime read, and no direct history access.");
} finally {
  // Clean CI-only objects and grants before dropping their roles.
  await client.query("DROP SCHEMA IF EXISTS private CASCADE");
  await client.query("DO $cleanup$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smh_migration_status_reader') THEN EXECUTE 'DROP OWNED BY smh_migration_status_reader'; EXECUTE 'DROP ROLE smh_migration_status_reader'; END IF; END $cleanup$");
  await client.query("DROP OWNED BY smh_migration_executor");
  await client.query("DROP ROLE IF EXISTS smh_migration_executor");
  await client.query("DROP OWNED BY smh_api_runtime");
  await client.query("DROP ROLE IF EXISTS smh_api_runtime");
  await client.query("DROP TABLE IF EXISTS public.schema_migrations");
  await client.end();
}
