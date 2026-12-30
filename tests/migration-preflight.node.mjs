import test from "node:test";
import assert from "node:assert/strict";
import { buildPreflightReport } from "../scripts/migration-preflight.mjs";

const source = [
  { version: 1, name: "initial", checksum_sha256: "a".repeat(64) },
  { version: 2, name: "next", checksum_sha256: "b".repeat(64) },
];
const identity = { projectId: "project", branchId: "branch", databaseName: "shwe_mong_hsat" };
const expected = { ...identity };
const roles = [
  { rolname: "smh_api_runtime", rolcanlogin: true, rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false, rolbypassrls: false, rolinherit: true },
  ...["smh_admin_authority_owner", "smh_customer_bootstrap_owner", "smh_migration_status_reader"].map((rolname) => ({
    rolname, rolcanlogin: false, rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false, rolbypassrls: false, rolinherit: false,
  })),
];

function input(overrides = {}) {
  return {
    source, identity, expected, authUserExists: true, historyExists: true,
    checksumColumnExists: true,
    history: [
      { version: 1, name: "initial", checksum_sha256: "a".repeat(64) },
      { version: 2, name: "next", checksum_sha256: "b".repeat(64) },
    ],
    roles, statusFunctionExists: true, statusReaderRoleExists: true, ownerAuthorityExists: true, bootstrapPrerequisitesOk: true, statusFunctionSecurityOk: true,
    ...overrides,
  };
}

test("read-only preflight report passes a fully ready matching target", () => {
  const report = buildPreflightReport(input());
  assert.equal(report.ok, true);
  assert.equal(report.blockerCount, 0);
  assert.equal(report.readinessCount, 0);
});

test("preflight blocks missing Neon Auth, owner authority and required roles", () => {
  const report = buildPreflightReport(input({ authUserExists: false, ownerAuthorityExists: false, roles: [] }));
  assert.equal(report.ok, false);
  assert.ok(report.findings.some((item) => item.check === "neon_auth" && !item.ok));
  assert.ok(report.findings.some((item) => item.check === "app_owner_authority" && !item.ok));
  assert.ok(report.findings.some((item) => item.check === "role:smh_api_runtime" && !item.ok));
});

test("preflight blocks gaps, source-name drift and checksum mismatch", () => {
  const report = buildPreflightReport(input({
    history: [
      { version: 1, name: "wrong_name", checksum_sha256: "c".repeat(64) },
      { version: 3, name: "future", checksum_sha256: null },
    ],
  }));
  assert.equal(report.ok, false);
  assert.ok(report.findings.some((item) => item.check === "migration_history" && !item.ok));
  assert.ok(report.findings.some((item) => item.check === "checksums" && !item.ok));
});

test("preflight treats an unapplied migration status function as readiness blocker, not a DB write", () => {
  const report = buildPreflightReport(input({ statusFunctionExists: false, statusReaderRoleExists: false }));
  assert.equal(report.ok, false);
  assert.ok(report.findings.some((item) => item.check === "migration_status_reader" && !item.ok));
});


test("preflight blocks a missing primary_owner authority or bootstrap prerequisite", () => {
  const report = buildPreflightReport(input({ ownerAuthorityExists: false, bootstrapPrerequisitesOk: false }));
  assert.equal(report.ok, false);
  assert.ok(report.findings.some((item) => item.check === "app_owner_authority" && !item.ok));
  assert.ok(report.findings.some((item) => item.check === "owner_bootstrap_prerequisites" && !item.ok));
});


test("preflight blocks an installed migration status function with unsafe owner or ACL", () => {
  const report = buildPreflightReport(input({ statusFunctionSecurityOk: false }));
  assert.equal(report.ok, false);
  assert.ok(report.findings.some((item) => item.check === "migration_status_function_security" && !item.ok));
});


test("apply preflight permits pending readiness only when no hard blocker exists", () => {
  const report = buildPreflightReport(input({
    history: [{ version: 1, name: "initial", checksum_sha256: "a".repeat(64) }],
    statusFunctionExists: false,
    statusReaderRoleExists: false,
    statusFunctionSecurityOk: false,
  }));
  assert.equal(report.ok, false);
  assert.equal(report.canApply, true);
  assert.ok(report.readinessCount > 0);
});

test("apply preflight still blocks target, authority, role and checksum blockers", () => {
  const report = buildPreflightReport(input({ ownerAuthorityExists: false }));
  assert.equal(report.canApply, false);
  assert.ok(report.blockerCount > 0);
});


test("apply preflight permits only source-matched NULL checksum adoption when explicitly requested", () => {
  const report = buildPreflightReport(input({
    history: [
      { version: 1, name: "initial", checksum_sha256: null },
      { version: 2, name: "next", checksum_sha256: null },
    ],
    allowNullChecksumAdoption: true,
  }));
  assert.equal(report.canApply, true);
  assert.equal(report.ok, false);
  assert.ok(report.findings.some((item) => item.check === "checksums" && item.severity === "READINESS" && !item.ok));
});

test("NULL checksum adoption remains blocked when source migration names drift", () => {
  const report = buildPreflightReport(input({
    history: [
      { version: 1, name: "wrong_name", checksum_sha256: null },
      { version: 2, name: "next", checksum_sha256: null },
    ],
    allowNullChecksumAdoption: true,
  }));
  assert.equal(report.canApply, false);
  assert.ok(report.findings.some((item) => item.check === "migration_history" && !item.ok));
});
