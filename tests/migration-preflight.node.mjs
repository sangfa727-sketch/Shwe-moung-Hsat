import test from "node:test";
import assert from "node:assert/strict";
import { buildPreflightReport, isSafeStatusReaderMemberships } from "../scripts/migration-preflight.mjs";

const names = [
  "core_schema", "role_registration_requests", "single_role_per_account",
  "restrict_customer_role_helper", "migration_checksums", "signed_customer_bootstrap",
  "catalogue_read_grants", "customer_account_grants", "order_core_grants",
  "rider_api_grants", "admin_settlement", "app_owner_authority",
  "primary_owner_self_registration", "shop_owner_management_read_grants",
  "migration_status_read_function",
];
const source = names.map((name, index) => ({
  version: index + 1, name, checksum_sha256: (index + 1).toString(16).padStart(64, "0"),
}));
const identity = { projectId: "project", branchId: "branch", databaseName: "shwe_mong_hsat" };
const expected = { ...identity };
const roles = [
  { rolname: "smh_api_runtime", rolcanlogin: true, rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false, rolbypassrls: false, rolinherit: true },
  ...["smh_admin_authority_owner", "smh_customer_bootstrap_owner", "smh_migration_status_reader"].map((rolname) => ({
    rolname, rolcanlogin: false, rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false, rolbypassrls: false, rolinherit: false,
  })),
];
const fullHistory = source.map((migration) => ({ ...migration }));

function input(overrides = {}) {
  return {
    source, identity, expected, authUserExists: true, ownerIdentityExists: true,
    ownerAuthorityTableExists: true, ownerAuthorityExists: true,
    historyExists: true, checksumColumnExists: true, history: fullHistory,
    roles, statusFunctionExists: true, statusReaderRoleExists: true,
    bootstrapPrerequisitesOk: true, statusFunctionSecurityOk: true,
    ...overrides,
  };
}

test("read-only preflight passes a fully ready matching target", () => {
  const report = buildPreflightReport(input());
  assert.equal(report.ok, true);
  assert.equal(report.canApply, true);
  assert.equal(report.blockerCount, 0);
  assert.equal(report.readinessCount, 0);
});

test("preflight blocks missing Neon Auth, exact Owner identity and required runtime role", () => {
  const report = buildPreflightReport(input({
    authUserExists: false, ownerIdentityExists: false,
    roles: roles.filter((role) => role.rolname !== "smh_api_runtime"),
  }));
  assert.equal(report.ok, false);
  assert.ok(report.findings.some((item) => item.check === "neon_auth" && !item.ok));
  assert.ok(report.findings.some((item) => item.check === "app_owner_identity" && !item.ok));
  assert.ok(report.findings.some((item) => item.check === "role:smh_api_runtime" && !item.ok && item.severity === "BLOCKER"));
});

test("preflight blocks gaps, source-name drift and checksum mismatch", () => {
  const report = buildPreflightReport(input({
    history: [
      { version: 1, name: "wrong_name", checksum_sha256: "c".repeat(64) },
      { version: 3, name: "future", checksum_sha256: null },
    ],
  }));
  assert.equal(report.canApply, false);
  assert.ok(report.findings.some((item) => item.check === "migration_history" && !item.ok));
  assert.ok(report.findings.some((item) => item.check === "checksums" && !item.ok));
});

test("preflight treats an unapplied migration 0015 reader/function as expected readiness", () => {
  const report = buildPreflightReport(input({
    history: fullHistory.slice(0, 14),
    statusFunctionExists: false,
    statusReaderRoleExists: false,
    statusFunctionSecurityOk: false,
  }));
  assert.equal(report.ok, false);
  assert.equal(report.canApply, true);
  assert.ok(report.findings.some((item) => item.check === "migration_status_reader" && !item.ok && item.severity === "READINESS"));
});

test("preflight blocks a missing primary_owner authority after migration 0012 is recorded", () => {
  const report = buildPreflightReport(input({ ownerAuthorityExists: false, bootstrapPrerequisitesOk: false }));
  assert.equal(report.canApply, false);
  assert.ok(report.findings.some((item) => item.check === "app_owner_authority" && !item.ok));
  assert.ok(report.findings.some((item) => item.check === "owner_bootstrap_prerequisites" && !item.ok));
});

test("preflight blocks an installed migration status function with unsafe owner or ACL", () => {
  const report = buildPreflightReport(input({ statusFunctionSecurityOk: false }));
  assert.equal(report.canApply, false);
  assert.ok(report.findings.some((item) => item.check === "migration_status_function_security" && !item.ok && item.severity === "BLOCKER"));
});

test("apply preflight permits pending readiness only when no hard blocker exists", () => {
  const report = buildPreflightReport(input({
    history: fullHistory.slice(0, 14),
    statusFunctionExists: false,
    statusReaderRoleExists: false,
    statusFunctionSecurityOk: false,
  }));
  assert.equal(report.ok, false);
  assert.equal(report.canApply, true);
  assert.ok(report.readinessCount > 0);
});

test("apply preflight blocks target, Owner identity, runtime role and checksum blockers", () => {
  const report = buildPreflightReport(input({
    ownerIdentityExists: false,
    roles: roles.filter((role) => role.rolname !== "smh_api_runtime"),
  }));
  assert.equal(report.canApply, false);
  assert.ok(report.blockerCount > 0);
});

test("apply preflight permits source-matched NULL checksum adoption only when explicitly requested", () => {
  const history = fullHistory.map((row) => ({ ...row }));
  history[12].checksum_sha256 = null;
  history[13].checksum_sha256 = null;
  const report = buildPreflightReport(input({ history, allowNullChecksumAdoption: true }));
  assert.equal(report.canApply, true);
  assert.equal(report.ok, false);
  assert.ok(report.findings.some((item) => item.check === "checksums" && item.severity === "READINESS" && !item.ok));
});

test("NULL checksum adoption remains blocked when source migration names drift", () => {
  const history = fullHistory.map((row) => ({ ...row }));
  history[12].name = "wrong_name";
  history[12].checksum_sha256 = null;
  const report = buildPreflightReport(input({ history, allowNullChecksumAdoption: true }));
  assert.equal(report.canApply, false);
  assert.ok(report.findings.some((item) => item.check === "migration_history" && !item.ok));
});

test("Production preflight allows migration-created Owner tables and roles when base prerequisites and runtime are ready", () => {
  const report = buildPreflightReport(input({
    history: fullHistory.slice(0, 5),
    ownerIdentityExists: true,
    ownerAuthorityTableExists: false,
    ownerAuthorityExists: false,
    roles: [roles[0]],
    statusReaderRoleExists: false,
    statusFunctionExists: false,
    statusFunctionSecurityOk: false,
  }));
  assert.equal(report.canApply, true);
  assert.ok(report.findings.some((item) => item.check === "role:smh_customer_bootstrap_owner" && item.ok && item.detail.includes("will create")));
  assert.ok(report.findings.some((item) => item.check === "app_owner_authority_table" && item.ok));
});

test("Production preflight blocks until runtime role and designated Owner Auth identity are provisioned", () => {
  const report = buildPreflightReport(input({
    history: fullHistory.slice(0, 5),
    ownerIdentityExists: false,
    ownerAuthorityTableExists: false,
    ownerAuthorityExists: false,
    roles: [],
    statusReaderRoleExists: false,
    statusFunctionExists: false,
    statusFunctionSecurityOk: false,
  }));
  assert.equal(report.canApply, false);
  assert.ok(report.findings.some((item) => item.check === "app_owner_identity" && !item.ok));
  assert.ok(report.findings.some((item) => item.check === "role:smh_api_runtime" && !item.ok));
});

test("target-scoped preflight reports v0015 as the ceiling while v0016 remains unapplied", () => {
  const extendedSource = [...source, {
    version: 16, name: "owner_command_identity",
    checksum_sha256: "1".repeat(64),
  }];
  const history = fullHistory.slice(0, 14).map((row) => ({ ...row }));
  history[12].checksum_sha256 = null;
  history[13].checksum_sha256 = null;
  const report = buildPreflightReport(input({
    source: extendedSource,
    history,
    statusFunctionExists: false,
    statusReaderRoleExists: false,
    statusFunctionSecurityOk: false,
    allowNullChecksumAdoption: true,
    targetVersion: 15,
  }));
  assert.equal(report.latestSourceVersion, 15);
  assert.equal(report.latestAppliedVersion, 14);
  assert.equal(report.canApply, true);
  assert.ok(report.findings.some((item) => item.check === "source_head" && item.detail.includes("Source latest v15")));
  assert.ok(report.findings.some((item) => item.check === "checksums" && item.severity === "READINESS"));
});

test("target-scoped preflight blocks when the database already contains a migration beyond the requested target", () => {
  const extendedSource = [...source, {
    version: 16, name: "owner_command_identity",
    checksum_sha256: "1".repeat(64),
  }];
  const history = [...fullHistory, {
    version: 16, name: "owner_command_identity",
    checksum_sha256: "1".repeat(64),
  }];
  const report = buildPreflightReport(input({
    source: extendedSource,
    history,
    targetVersion: 15,
  }));
  assert.equal(report.canApply, false);
  assert.ok(report.findings.some((item) => item.check === "migration_history" && !item.ok));
});


test("status reader allows only Neon bootstrap ADMIN membership without INHERIT or SET", () => {
  assert.equal(isSafeStatusReaderMemberships([]), true);
  assert.equal(isSafeStatusReaderMemberships([{
    granted_role: "smh_migration_status_reader", member_role: "shwe_mong_hsat_app",
    grantor_role: "cloud_admin", admin_option: true, inherit_option: false, set_option: false,
  }]), true);
  assert.equal(isSafeStatusReaderMemberships([{
    granted_role: "smh_migration_status_reader", member_role: "shwe_mong_hsat_app",
    grantor_role: "shwe_mong_hsat_app", admin_option: false, inherit_option: false, set_option: true,
  }]), false);
});

test("status reader rejects Runtime membership, unexpected grantors and role nesting", () => {
  const base = {
    granted_role: "smh_migration_status_reader",
    member_role: "shwe_mong_hsat_app",
    grantor_role: "cloud_admin",
    admin_option: true,
    inherit_option: false,
    set_option: false,
  };
  assert.equal(isSafeStatusReaderMemberships([{ ...base, member_role: "smh_api_runtime" }]), false);
  assert.equal(isSafeStatusReaderMemberships([{ ...base, member_role: "smh_migration_status_reader" }]), false);
  assert.equal(isSafeStatusReaderMemberships([{ ...base, granted_role: "other_role" }]), false);
  assert.equal(isSafeStatusReaderMemberships([{ ...base, grantor_role: "shwe_mong_hsat_app" }]), false);
  assert.equal(isSafeStatusReaderMemberships([{ ...base, inherit_option: true }]), false);
  assert.equal(isSafeStatusReaderMemberships([{ ...base, set_option: true }]), false);
  assert.equal(isSafeStatusReaderMemberships([{ ...base, admin_option: false }]), false);
  assert.equal(isSafeStatusReaderMemberships([base, { ...base, member_role: "smh_api_runtime" }]), false);
});
