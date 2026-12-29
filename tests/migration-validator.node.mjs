import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { validateMigrationFiles } from "../scripts/validate-migrations.mjs";
import { rollbackAndRethrow } from "../scripts/run-migrations.mjs";

const migration = (version, name, extra = "") => ({
  name: String(version).padStart(4, "0") + "_" + name + ".sql",
  sql: "INSERT INTO public.schema_migrations(version, name) VALUES (" + version + ", '" + name + "') ON CONFLICT (version) DO NOTHING;\n" + extra,
});

test("accepts a contiguous migration sequence with matching history metadata", () => {
  const result = validateMigrationFiles([
    migration(1, "core_schema"),
    migration(2, "role_registration_requests"),
    migration(3, "single_role_per_account"),
    migration(4, "restrict_customer_role_helper"),
  ]);
  assert.equal(result.ok, true, result.errors.join("\n"));
  assert.equal(result.migrations.length, 4);
});

test("rejects a filename/history version mismatch", () => {
  const result = validateMigrationFiles([{
    name: "0001_core_schema.sql",
    sql: "INSERT INTO public.schema_migrations(version, name) VALUES (2, 'core_schema');",
  }]);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /does not match recorded version/);
});

test("rejects duplicate versions and gaps", () => {
  const result = validateMigrationFiles([
    migration(1, "core_schema"),
    migration(1, "duplicate"),
    migration(3, "third"),
  ]);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /Duplicate migration version/);
  assert.match(result.errors.join(" "), /Migration sequence gap/);
});

test("rejects missing or multiple migration-history inserts", () => {
  const result = validateMigrationFiles([
    { name: "0001_core_schema.sql", sql: "SELECT 1;" },
    migration(2, "second", "INSERT INTO public.schema_migrations(version, name) VALUES (2, 'second');"),
  ]);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /expected exactly one literal/);
});

test("rejects migration-owned transaction boundaries", () => {
  const result = validateMigrationFiles([migration(1, "core_schema", "BEGIN;")]);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /transaction control is not allowed/);
});

test("rejects unexpected migration filenames", () => {
  const result = validateMigrationFiles([{ name: "README.sql", sql: "SELECT 1;" }]);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /Unexpected migration filename/);
});

test("migration 0015 exposes bounded read-only history through an owner-gated API function", async () => {
  const sql = await readFile(new URL("../db/migrations/0015_migration_status_read_function.sql", import.meta.url), "utf8");
  assert.match(sql, /CREATE OR REPLACE FUNCTION private\.get_migration_status\(\)/);
  assert.match(sql, /LANGUAGE sql\s+STABLE\s+SECURITY DEFINER/);
  assert.match(sql, /SET search_path = pg_catalog, public/);
  assert.match(sql, /REVOKE ALL ON FUNCTION private\.get_migration_status\(\) FROM PUBLIC/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION private\.get_migration_status\(\) TO smh_api_runtime/);
  assert.match(sql, /CREATE ROLE smh_migration_status_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS/);
  assert.match(sql, /GRANT SELECT ON TABLE public\\.schema_migrations TO smh_migration_status_reader/);
  assert.match(sql, /ALTER FUNCTION private\\.get_migration_status\\(\\) OWNER TO smh_migration_status_reader/);
  assert.match(sql, /REVOKE CREATE ON SCHEMA private FROM smh_migration_status_reader/);
  assert.match(sql, /GRANT smh_migration_status_reader TO CURRENT_USER/);
  assert.match(sql, /REVOKE smh_migration_status_reader FROM CURRENT_USER/);
  assert.ok(sql.indexOf("REVOKE ALL ON FUNCTION") < sql.indexOf("ALTER FUNCTION"));
  assert.ok(sql.indexOf("GRANT EXECUTE ON FUNCTION") < sql.indexOf("ALTER FUNCTION"));
  assert.match(sql, /'checksumPresent', checksum_sha256 IS NOT NULL/);
  assert.doesNotMatch(sql, /'checksum'\s*,\s*checksum_sha256/);
  assert.doesNotMatch(sql, /\b(?:UPDATE|DELETE)\s+public\.schema_migrations\b/i);
  assert.match(sql, /GRANT SELECT ON TABLE public\\.schema_migrations TO smh_migration_status_reader/);
  assert.doesNotMatch(sql, /GRANT SELECT ON TABLE public\\.schema_migrations TO (?:PUBLIC|smh_api_runtime)/i);
});

test("migration 0004 revokes PUBLIC helper execution without granting runtime in the app migration", async () => {
  const sql = await readFile(new URL("../db/migrations/0004_restrict_customer_role_helper.sql", import.meta.url), "utf8");
  assert.ok(sql.includes("REVOKE EXECUTE ON FUNCTION public.ensure_customer_role(uuid) FROM PUBLIC"));
  assert.ok(!sql.includes("GRANT EXECUTE ON FUNCTION public.ensure_customer_role(uuid) TO smh_api_runtime"));
});

test("runtime provisioning is profile-only and rejects unsafe or inherited roles", async () => {
  const sql = await readFile(new URL("../db/provisioning/0001_profile_runtime_grants.sql", import.meta.url), "utf8");
  assert.ok(sql.includes("rolsuper") && sql.includes("rolbypassrls"));
  assert.ok(sql.includes("pg_auth_members"));
  assert.ok(sql.includes("GRANT SELECT (user_id, role)"));
  assert.ok(sql.includes("GRANT EXECUTE ON FUNCTION public.ensure_customer_role(uuid) TO smh_api_runtime"));
  assert.ok(sql.includes("REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public"));
  assert.ok(!sql.includes("ALTER ROLE") && !sql.includes("PASSWORD "));
});


test("runtime provisioning clears table and column ACLs across every public table before regranting the profile allowlist", async () => {
  const sql = await readFile(new URL("../db/provisioning/0001_profile_runtime_grants.sql", import.meta.url), "utf8");
  assert.match(sql, /(?:^|\n)BEGIN;\n/);
  assert.match(sql, /REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM smh_api_runtime/);
  assert.match(sql, /c\.relkind IN \('r', 'p', 'v', 'm', 'f'\)/);
  assert.match(sql, /REVOKE ALL \(%s\) ON TABLE public\.%I FROM smh_api_runtime/);
  assert.match(sql, /column_target\.table_name = 'profiles'/);
  assert.match(sql, /column_target\.table_name = 'user_roles'/);
  assert.match(sql, /has_column_privilege/);
  assert.match(sql, /has_table_privilege/);
  assert.match(sql, /has_sequence_privilege/);
  assert.match(sql, /has_schema_privilege\('smh_api_runtime', 'public', 'CREATE'\)/);
  assert.match(sql, /has_database_privilege\('smh_api_runtime', current_database\(\), 'CREATE'\)/);
  assert.match(sql, /COMMIT;\s*$/);
  assert.doesNotMatch(sql, /REVOKE ALL PRIVILEGES ON TABLE public\.role_requests/);
});

test("runtime provisioning has a transaction-scoped fail-closed postcondition block", async () => {
  const sql = await readFile(new URL("../db/provisioning/0001_profile_runtime_grants.sql", import.meta.url), "utf8");
  assert.match(sql, /DO \$postconditions\$/);
  assert.match(sql, /Runtime column ACL mismatch/);
  assert.match(sql, /Runtime role has unexpected table-level privileges/);
  assert.match(sql, /Runtime role has unexpected sequence privileges/);
});


test("migration 0006 revokes every role_requests column privilege and verifies effective denial", async () => {
  const sql = await readFile(new URL("../db/migrations/0006_signed_customer_bootstrap.sql", import.meta.url), "utf8");
  assert.ok(sql.includes("REVOKE ALL (%s) ON TABLE public.role_requests FROM smh_api_runtime"));
  assert.ok(!sql.includes("REVOKE SELECT (%s) ON TABLE public.role_requests FROM smh_api_runtime"));
  assert.ok(sql.includes("DO $role_request_acl_postcondition$"));
  assert.ok(sql.includes("has_table_privilege('smh_api_runtime', 'public.role_requests', 'INSERT')"));
  assert.ok(sql.includes("has_column_privilege('smh_api_runtime', 'public.role_requests', target_column.column_name, 'INSERT')"));
  assert.ok(sql.includes("has_column_privilege('smh_api_runtime', 'public.role_requests', target_column.column_name, 'UPDATE')"));
  assert.ok(sql.includes("has_column_privilege('smh_api_runtime', 'public.role_requests', target_column.column_name, 'REFERENCES')"));
});

test("runtime provisioning checks migration history before its first privilege mutation", async () => {
  const sql = await readFile(new URL("../db/provisioning/0001_profile_runtime_grants.sql", import.meta.url), "utf8");
  const begin = sql.indexOf("BEGIN;");
  const guard = sql.indexOf("DO $migration_history_guard$");
  const firstGrant = sql.indexOf("GRANT ");
  const firstRevoke = sql.indexOf("REVOKE ");
  const firstMutation = Math.min(firstGrant, firstRevoke);
  assert.ok(begin >= 0 && guard > begin && firstMutation > guard);
  assert.ok(sql.includes("to_regclass('public.schema_migrations') IS NULL"));
  assert.ok(sql.includes("FROM public.schema_migrations\n  WHERE version = 6"));
  assert.ok(sql.includes("version_six_name IS DISTINCT FROM 'signed_customer_bootstrap'"));
  assert.ok(sql.includes("Migration 0006 signed_customer_bootstrap is applied; legacy provisioning is permanently disabled"));
  assert.ok(sql.includes("WHERE version > 6"));
});

test("runtime provisioning retains the pre-v6 helper grant only behind the migration-history guard", async () => {
  const sql = await readFile(new URL("../db/provisioning/0001_profile_runtime_grants.sql", import.meta.url), "utf8");
  const guardEnd = sql.indexOf("$migration_history_guard$;");
  const legacyGrant = sql.indexOf("GRANT EXECUTE ON FUNCTION public.ensure_customer_role(uuid) TO smh_api_runtime");
  assert.ok(guardEnd >= 0 && legacyGrant > guardEnd);
  assert.ok(sql.includes("BEGIN;") && sql.trimEnd().endsWith("COMMIT;"));
});


test("runtime provisioning fails closed when migration history cannot be read", async () => {
  const sql = await readFile(new URL("../db/provisioning/0001_profile_runtime_grants.sql", import.meta.url), "utf8");
  const guardStart = sql.indexOf("DO $migration_history_guard$");
  const guardEnd = sql.indexOf("$migration_history_guard$;", guardStart);
  const guard = guardStart >= 0 && guardEnd >= 0 ? sql.slice(guardStart, guardEnd + "$migration_history_guard$;".length) : "";
  assert.ok(guard);
  assert.ok(guard.includes("SELECT count(*), min(name)"));
  assert.ok(guard.includes("FROM public.schema_migrations"));
  assert.ok(!guard.includes("EXCEPTION WHEN"));
  assert.ok(guard.includes("to_regclass('public.schema_migrations') IS NULL"));
});


test("migration 0013 gates App Owner bootstrap on verified designated identity and a singleton transaction", async () => {
  const sql = await readFile(new URL("../db/migrations/0013_primary_owner_self_registration.sql", import.meta.url), "utf8");
  assert.match(sql, /v_verified IS DISTINCT FROM TRUE/);
  assert.match(sql, /sangfa727@gmail\.com/);
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /app_owner_singleton_idx/);
  assert.match(sql, /role_conflict/);
  assert.match(sql, /REVOKE ALL ON FUNCTION private\.bootstrap_primary_owner/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION private\.bootstrap_primary_owner\(uuid, text, text\) TO smh_api_runtime/);
  assert.doesNotMatch(sql, /GRANT INSERT .* TO smh_api_runtime/);
});


test("migration rollback preserves the original error when rollback succeeds", async () => {
  const original = new Error("migration SQL failed");
  const calls = [];
  const client = { query: async (sql) => { calls.push(sql); } };
  await assert.rejects(
    rollbackAndRethrow(client, original, "Migration 16"),
    (error) => {
      assert.match(error.message, /failed and was rolled back: migration SQL failed/);
      assert.equal(error.cause, original);
      return true;
    },
  );
  assert.deepEqual(calls, ["ROLLBACK"]);
});

test("migration rollback reports both errors and uncertain state when rollback fails", async () => {
  const original = new Error("migration SQL failed");
  const rollback = new Error("connection lost during rollback");
  const client = { query: async () => { throw rollback; } };
  await assert.rejects(
    rollbackAndRethrow(client, original, "Migration 16"),
    (error) => {
      assert.ok(error instanceof AggregateError);
      assert.match(error.message, /transaction state is uncertain/);
      assert.match(error.message, /migration SQL failed/);
      assert.match(error.message, /connection lost during rollback/);
      assert.equal(error.cause, original);
      assert.deepEqual(error.errors, [original, rollback]);
      return true;
    },
  );
});

test("Owner DB Migration source manifest stays synchronized with SQL migration files", async () => {
  const component = await readFile(new URL("../components/NeonAdmin.tsx", import.meta.url), "utf8");
  const files = await readdir(new URL("../db/migrations/", import.meta.url));
  const entries = await Promise.all(files.filter((name) => name.endsWith(".sql")).map(async (name) => ({
    name,
    sql: await readFile(new URL("../db/migrations/" + name, import.meta.url), "utf8"),
  })));
  const validation = validateMigrationFiles(entries);
  assert.equal(validation.ok, true, validation.errors.join("\\n"));

  const manifestMatch = /const SOURCE_MIGRATIONS = \[([\s\S]*?)\] as const;/.exec(component);
  assert.ok(manifestMatch, "NeonAdmin.tsx must declare SOURCE_MIGRATIONS");
  const manifest = [...manifestMatch[1].matchAll(/\[(\d+),\s*"([a-z0-9_]+)"\]/g)]
    .map((match) => [Number(match[1]), match[2]]);
  const source = validation.migrations.map(({ version, name }) => [version, name]);
  assert.deepEqual(manifest, source, "Owner UI migration manifest must exactly match db/migrations SQL files");
});
