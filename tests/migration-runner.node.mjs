import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { parseTargetVersion, planMigrations, planSourceListing, sha256, checksumBackfillMigrations, validateChecksumAdoptionFlags, validateLegacyChecksumAdoption, validateNullChecksumAdoption, validateNullChecksumAdoptionAvailability, validateNullChecksumAdoptionTarget, validateDatabaseTargetIdentity, verifyAppliedChecksums } from "../scripts/run-migrations.mjs";

const source = [
  { version: 1, name: "core_schema", sql: "select 1;" },
  { version: 2, name: "role_registration_requests", sql: "select 2;" },
  { version: 3, name: "single_role_per_account", sql: "select 3;" },
  { version: 4, name: "restrict_customer_role_helper", sql: "select 4;" },
  { version: 5, name: "migration_checksums", sql: "select 5;" },
];

test("source-only listing honors a valid target version", () => {
  const extended = [...source, { version: 6, name: "signed_customer_bootstrap", sql: "select 6;" }];
  const plan = planSourceListing(extended, 5);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.pending.map((m) => m.version), [1, 2, 3, 4, 5]);
});

test("source-only listing rejects a target version absent from source", () => {
  const plan = planSourceListing(source, 6);
  assert.equal(plan.ok, false);
  assert.match(plan.errors.join(" "), /does not exist in source/);
});

test("plans all migrations for a clean Neon Auth database", () => {
  const plan = planMigrations(source, []);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.pending.map((m) => m.version), [1, 2, 3, 4, 5]);
});

test("plans only unapplied contiguous migrations", () => {
  const plan = planMigrations(source, [
    { version: 1, name: "core_schema" },
    { version: 2, name: "role_registration_requests" },
    { version: 3, name: "single_role_per_account" },
    { version: 4, name: "restrict_customer_role_helper" },
  ]);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.pending.map((m) => m.version), [5]);
});

test("rejects applied migration name drift", () => {
  const plan = planMigrations(source, [{ version: 2, name: "unexpected_name" }]);
  assert.equal(plan.ok, false);
  assert.match(plan.errors.join(" "), /name drift/);
});

test("rejects unknown database migration versions", () => {
  const plan = planMigrations(source, [{ version: 9, name: "untracked" }]);
  assert.equal(plan.ok, false);
  assert.match(plan.errors.join(" "), /source file is missing/);
});

test("rejects gaps in applied history before applying pending files", () => {
  const plan = planMigrations(source, [
    { version: 1, name: "core_schema" },
    { version: 3, name: "single_role_per_account" },
  ]);
  assert.equal(plan.ok, false);
});


test("rejects a missing historical version even when later versions are applied", () => {
  const plan = planMigrations(source, [
    { version: 1, name: "core_schema" },
    { version: 2, name: "role_registration_requests" },
    { version: 4, name: "restrict_customer_role_helper" },
  ]);
  assert.equal(plan.ok, false);
  assert.match(plan.errors.join(" "), /Applied migration history has a gap at version 3/);
});

test("only migration v5 baselines old checksums; later migrations update themselves", () => {
  assert.deepEqual(checksumBackfillMigrations(5, source).map((migration) => migration.version), [1, 2, 3, 4, 5]);
  assert.deepEqual(checksumBackfillMigrations(15, [...source, { version: 15, name: "migration_status_read_function", sql: "select 15;" }]).map((migration) => migration.version), [15]);
});

test("computes canonical SHA-256 fingerprints independent of LF or CRLF line endings", () => {
  assert.equal(sha256("select 1;"), "354b7196c9ba5fb4b21cf615bb6ec4cd5c07503c34229feef033fc081a8c03f4");
  assert.equal(sha256("select 1;\n"), sha256("select 1;\r\n"));
  assert.notEqual(sha256("select 1;"), sha256("select 1;\n"));
});

test("accepts historical Windows CRLF checksums while checking current LF source", () => {
  const sql = "select 1;\n";
  const windowsChecksum = createHash("sha256").update(sql.replace(/\n/g, "\r\n"), "utf8").digest("hex");
  const result = verifyAppliedChecksums(
    [{ version: 1, name: "core_schema", sql }],
    [{ version: 1, name: "core_schema", checksum_sha256: windowsChecksum }],
  );
  assert.deepEqual(result, { ok: true, errors: [] });
});
test("accepts exact applied checksums", () => {
  const rows = source.slice(0, 2).map((m) => ({ version: m.version, name: m.name, checksum_sha256: sha256(m.sql) }));
  assert.deepEqual(verifyAppliedChecksums(source, rows), { ok: true, errors: [] });
});

test("rejects edited historical SQL after checksum adoption", () => {
  const rows = [{ version: 1, name: source[0].name, checksum_sha256: sha256("old sql") }];
  const result = verifyAppliedChecksums(source, rows);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /checksum drift/);
});

test("rejects missing or malformed stored checksums", () => {
  const result = verifyAppliedChecksums(source, [{ version: 1, name: source[0].name, checksum_sha256: null }]);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(" "), /no valid stored SHA-256 checksum/);
});

test("allows explicit legacy checksum adoption when v4 and v5 are both pending", () => {
  const plan = planMigrations(source, [
    { version: 1, name: "core_schema" },
    { version: 2, name: "role_registration_requests" },
    { version: 3, name: "single_role_per_account" },
  ]);
  assert.deepEqual(plan.pending.map((m) => m.version), [4, 5]);
  assert.equal(validateLegacyChecksumAdoption(plan, true).ok, true);
});

test("requires explicit approval for legacy checksum adoption", () => {
  const plan = planMigrations(source, [
    { version: 1, name: "core_schema" },
    { version: 2, name: "role_registration_requests" },
    { version: 3, name: "single_role_per_account" },
  ]);
  const result = validateLegacyChecksumAdoption(plan, false);
  assert.equal(result.ok, false);
  assert.match(result.error, /--apply --adopt-checksums/);
});

test("rejects checksum adoption if migration 0005 is not pending", () => {
  const plan = planMigrations(source, source.slice(0, 5).map(({ version, name }) => ({ version, name })));
  assert.equal(validateLegacyChecksumAdoption(plan, true).ok, false);
});

test("rejects legacy checksum adoption when migrations after v5 are also pending", () => {
  const extended = [...source, { version: 6, name: "future_migration", sql: "select 6;" }];
  const plan = planMigrations(extended, [
    { version: 1, name: "core_schema" },
    { version: 2, name: "role_registration_requests" },
    { version: 3, name: "single_role_per_account" },
  ]);
  const result = validateLegacyChecksumAdoption(plan, true);
  assert.equal(result.ok, false);
  assert.match(result.error, /no later migration/);
});


test("parses an explicit positive target version safely", () => {
  assert.equal(parseTargetVersion(["--apply", "--target-version=5"]), 5);
  assert.equal(parseTargetVersion(["--apply"]), null);
});

test("rejects malformed, duplicate, zero, and unsafe target versions", () => {
  for (const argv of [
    ["--target-version"],
    ["--target-version="],
    ["--target-version=0"],
    ["--target-version=-1"],
    ["--target-version=1.5"],
    ["--target-version=9007199254740992"],
    ["--target-version=4", "--target-version=5"],
  ]) assert.throws(() => parseTargetVersion(argv), /target-version/i);
});

test("limits pending migrations to target v5 while v6 remains pending", () => {
  const extended = [...source, { version: 6, name: "signed_customer_bootstrap", sql: "select 6;" }];
  const plan = planMigrations(extended, [
    { version: 1, name: "core_schema" },
    { version: 2, name: "role_registration_requests" },
    { version: 3, name: "single_role_per_account" },
  ], 5);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.pending.map((m) => m.version), [4, 5]);
  assert.equal(validateLegacyChecksumAdoption(plan, true).ok, true);
});

test("rejects a target below already-applied database history", () => {
  const extended = [...source, { version: 6, name: "signed_customer_bootstrap", sql: "select 6;" }];
  const plan = planMigrations(extended, [
    ...source.map(({ version, name }) => ({ version, name })),
    { version: 6, name: "signed_customer_bootstrap" },
  ], 5);
  assert.equal(plan.ok, false);
  assert.match(plan.errors.join(" "), /beyond requested target/);
});

test("rejects a target version absent from the migration source", () => {
  const plan = planMigrations(source, [], 6);
  assert.equal(plan.ok, false);
  assert.match(plan.errors.join(" "), /does not exist in source/);
});

test("requires --apply for either checksum adoption mode", () => {
  assert.equal(validateChecksumAdoptionFlags(false, true, false).ok, false);
  assert.equal(validateChecksumAdoptionFlags(false, false, true).ok, false);
  assert.equal(validateChecksumAdoptionFlags(true, true, false).ok, true);
  assert.equal(validateChecksumAdoptionFlags(true, false, true).ok, true);
});

test("rejects combining legacy and NULL checksum adoption modes", () => {
  const result = validateChecksumAdoptionFlags(true, true, true);
  assert.equal(result.ok, false);
  assert.match(result.error, /only one checksum adoption mode/);
});

test("requires a checksum column before NULL checksum adoption", () => {
  const result = validateNullChecksumAdoptionAvailability(false, [{ version: 1, name: "core_schema" }], true);
  assert.equal(result.ok, false);
  assert.match(result.error, /checksum_sha256 to exist/);
});

test("requires applied migration history before NULL checksum adoption", () => {
  const result = validateNullChecksumAdoptionAvailability(true, [], true);
  assert.equal(result.ok, false);
  assert.match(result.error, /existing applied migration history/);
});

test("does not require NULL checksum adoption prerequisites when the flag is absent", () => {
  assert.deepEqual(validateNullChecksumAdoptionAvailability(false, [], false), { ok: true, error: null });
});

test("allows NULL checksum adoption to be scoped to an explicit migration target", () => {
  assert.equal(validateNullChecksumAdoptionTarget(null, true).ok, true);
  assert.equal(validateNullChecksumAdoptionTarget(15, true).ok, true);
  assert.equal(validateNullChecksumAdoptionTarget(15, false).ok, true);
});

test("requires explicit opt-in to adopt NULL checksums on already-applied migrations", () => {
  const rows = source.slice(0, 2).map(({ version, name }) => ({ version, name, checksum_sha256: null }));
  const plan = planMigrations(source, rows);
  const result = validateNullChecksumAdoption(source, rows, plan, false);
  assert.equal(result.ok, false);
  assert.match(result.error, /--apply --adopt-null-checksums/);
});

test("plans NULL checksum adoption only when source matches and no migrations are pending", () => {
  const rows = source.slice(0, 2).map(({ version, name }) => ({ version, name, checksum_sha256: null }));
  const appliedSource = source.slice(0, 2);
  const plan = planMigrations(appliedSource, rows);
  const result = validateNullChecksumAdoption(appliedSource, rows, plan, true);
  assert.equal(result.ok, true);
  assert.deepEqual(result.rows, rows.map((row) => ({
    version: row.version,
    checksum_sha256: sha256(source[row.version - 1].sql),
  })));
});

test("defers explicit NULL checksum adoption until all pending source migrations commit", () => {
  const rows = source.slice(0, 2).map(({ version, name }) => ({ version, name, checksum_sha256: null }));
  const plan = planMigrations(source, rows);
  const result = validateNullChecksumAdoption(source, rows, plan, true);
  assert.equal(result.ok, true);
  assert.equal(result.deferred, true);
  assert.equal(result.rows.length, 2);
});

test("target-limited plans defer NULL checksum adoption until the selected target is fully applied", () => {
  const rows = source.slice(0, 2).map(({ version, name }) => ({ version, name, checksum_sha256: null }));
  const targetPlan = planMigrations(source, rows, 2);
  assert.equal(targetPlan.ok, true);
  assert.deepEqual(targetPlan.pending, []);
  assert.equal(validateNullChecksumAdoption(source, rows, targetPlan, true).deferred, false);
  assert.equal(validateNullChecksumAdoptionTarget(2, true).ok, true);
});

test("rejects NULL checksum adoption when historical source is missing or renamed", () => {
  const rows = [{ version: 2, name: "wrong_name", checksum_sha256: null }];
  const plan = planMigrations(source, rows);
  const result = validateNullChecksumAdoption(source, rows, plan, true);
  assert.equal(result.ok, false);
  assert.match(result.error, /source is missing or name differs/);
});

test("rejects NULL checksum adoption when no NULL rows exist", () => {
  const rows = source.slice(0, 2).map(({ version, name, sql }) => ({
    version, name, checksum_sha256: sha256(sql),
  }));
  const plan = planMigrations(source.slice(0, 2), rows);
  const result = validateNullChecksumAdoption(source.slice(0, 2), rows, plan, true);
  assert.equal(result.ok, false);
  assert.match(result.error, /No NULL checksums/);
});

test("accepts exact Neon project, branch, and database identity", () => {
  assert.deepEqual(validateDatabaseTargetIdentity(
    { projectId: "project-a", branchId: "br-development", databaseName: "shwe_mong_hsat" },
    { projectId: "project-a", branchId: "br-development", databaseName: "shwe_mong_hsat" },
  ), { ok: true, error: null });
});

test("rejects missing expected Neon target identity values", () => {
  const result = validateDatabaseTargetIdentity(
    { projectId: "project-a", branchId: "br-development", databaseName: "shwe_mong_hsat" },
    { projectId: "project-a", branchId: "", databaseName: "shwe_mong_hsat" },
  );
  assert.equal(result.ok, false);
  assert.match(result.error, /SMH_EXPECTED_NEON_BRANCH_ID/);
});

test("rejects mismatched Neon project, branch, or database identity", () => {
  const expected = { projectId: "project-a", branchId: "br-development", databaseName: "shwe_mong_hsat" };
  for (const [field, value] of [["projectId", "project-b"], ["branchId", "br-production"], ["databaseName", "other_db"]]) {
    const result = validateDatabaseTargetIdentity({ ...expected, [field]: value }, expected);
    assert.equal(result.ok, false);
    assert.match(result.error, /target mismatch/);
  }
});

test("rejects connections where Neon does not expose branch identity", () => {
  const result = validateDatabaseTargetIdentity(
    { projectId: "project-a", branchId: null, databaseName: "shwe_mong_hsat" },
    { projectId: "project-a", branchId: "br-development", databaseName: "shwe_mong_hsat" },
  );
  assert.equal(result.ok, false);
  assert.match(result.error, /did not report branchId/);
});

test("target-limited NULL checksum adoption ignores later source migrations and defers until target is applied", () => {
  const extended = [...source, { version: 6, name: "later_migration", sql: "select 6;" }];
  const rows = source.slice(0, 2).map(({ version, name }) => ({ version, name, checksum_sha256: null }));
  const targetPlan = planMigrations(extended, rows, 5);
  const adoption = validateNullChecksumAdoption(extended, rows, targetPlan, true);
  assert.equal(targetPlan.ok, true);
  assert.deepEqual(targetPlan.pending.map((migration) => migration.version), [3, 4, 5]);
  assert.equal(adoption.ok, true);
  assert.equal(adoption.deferred, true);
  const afterTargetPlan = planMigrations(extended, [...extended.filter((m) => m.version <= 5).map(({ version, name }) => ({ version, name }))], 5);
  assert.equal(afterTargetPlan.ok, true);
  assert.deepEqual(afterTargetPlan.pending, []);
});
