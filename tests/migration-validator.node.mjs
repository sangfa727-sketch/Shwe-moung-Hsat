import test from "node:test";
import assert from "node:assert/strict";
import { validateMigrationFiles } from "../scripts/validate-migrations.mjs";

const migration = (version, name, extra = "") => ({
  name: `${String(version).padStart(4, "0")}_${name}.sql`,
  sql: `INSERT INTO public.schema_migrations(version, name) VALUES (${version}, '${name}') ON CONFLICT (version) DO NOTHING;\\n${extra}`,
});

test("accepts a contiguous migration sequence with matching history metadata", () => {
  const result = validateMigrationFiles([
    migration(1, "core_schema"),
    migration(2, "role_registration_requests"),
    migration(3, "single_role_per_account"),
  ]);
  assert.equal(result.ok, true, result.errors.join("\\n"));
  assert.equal(result.migrations.length, 3);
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
