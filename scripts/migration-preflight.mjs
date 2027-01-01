import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import {
  planMigrations,
  validateDatabaseTargetIdentity,
  verifyAppliedChecksums,
  validateNullChecksumAdoption,
  parseTargetVersion,
} from "./run-migrations.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATIONS_DIR = path.join(ROOT, "db", "migrations");
const REQUIRED_ROLES = [
  // Runtime must be provisioned before migration 0006; the following
  // NOLOGIN owners are created by their respective migrations.
  { name: "smh_api_runtime", login: true, requiredFromVersion: 6, createdInVersion: null },
  { name: "smh_customer_bootstrap_owner", login: false, requiredFromVersion: 6, createdInVersion: 6 },
  { name: "smh_admin_authority_owner", login: false, requiredFromVersion: 12, createdInVersion: 12 },
];
const STATUS_READER_ROLE = "smh_migration_status_reader";
const MIGRATION_EXECUTOR_ROLE = "shwe_mong_hsat_app";

// PostgreSQL 16+ automatically records an ADMIN-only membership from the
// bootstrap superuser when a CREATEROLE executor creates a role. Neon records
// that grantor as cloud_admin. This one row is expected and cannot be revoked
// by the executor; any executor-created SET/INHERIT membership, Runtime
// membership, or membership involving the reader as a granted role is unsafe.
export function isSafeStatusReaderMemberships(memberships) {
  return memberships.every((membership) =>
    membership.granted_role === STATUS_READER_ROLE
    && membership.member_role === MIGRATION_EXECUTOR_ROLE
    && membership.grantor_role === "cloud_admin"
    && membership.admin_option === true
    && membership.inherit_option === false
    && membership.set_option === false
  );
}

export function buildPreflightReport({
  source, identity, expected, authUserExists, ownerIdentityExists,
  ownerAuthorityTableExists, ownerAuthorityExists, historyExists,
  checksumColumnExists, history, roles, statusFunctionExists,
  statusReaderRoleExists, bootstrapPrerequisitesOk,
  statusFunctionSecurityOk, allowNullChecksumAdoption = false, targetVersion = null,
}) {
  const findings = [];
  const target = validateDatabaseTargetIdentity(identity, expected);
  findings.push({ check: "target_identity", ok: target.ok, severity: "BLOCKER", detail: target.ok ? "Exact Neon project, branch and database match." : target.error });

  const plan = planMigrations(source, historyExists ? history : [], targetVersion);
  const selectedSource = targetVersion === null ? source : source.filter((migration) => migration.version <= targetVersion);
  findings.push({ check: "migration_history", ok: historyExists && plan.ok, severity: "BLOCKER", detail: !historyExists ? "public.schema_migrations is missing." : plan.ok ? "Applied history is contiguous and matches source version/name." : plan.errors.join("; ") });

  const latestSourceVersion = selectedSource.length ? selectedSource[selectedSource.length - 1].version : 0;
  const appliedVersions = history.map((row) => Number(row.version));
  const latestAppliedVersion = appliedVersions.length ? Math.max(...appliedVersions) : 0;
  const sourceHas = (version) => selectedSource.some((migration) => migration.version === version);
  const appliedHas = (version) => appliedVersions.includes(version);

  if (!checksumColumnExists) {
    findings.push({ check: "checksums", ok: false, severity: "BLOCKER", detail: "checksum_sha256 column is missing; legacy checksum state requires separate review." });
  } else {
    const nullRows = history.filter((row) => row.checksum_sha256 == null);
    const verified = verifyAppliedChecksums(source, history.filter((row) => row.checksum_sha256 != null));
    const adoption = nullRows.length > 0 && allowNullChecksumAdoption
      ? validateNullChecksumAdoption(source, history, plan, true)
      : null;
    const checksumsOk = verified.ok && (nullRows.length === 0 || adoption?.ok === true);
    const adoptionNeedsApply = nullRows.length > 0 && adoption?.ok === true;
    findings.push({
      check: "checksums",
      ok: checksumsOk && !adoptionNeedsApply,
      severity: adoptionNeedsApply && verified.ok ? "READINESS" : "BLOCKER",
      detail: [
        nullRows.length ? `NULL checksums: versions ${nullRows.map((row) => row.version).join(", ")}.` : "No NULL checksums.",
        adoptionNeedsApply ? "Explicit --adopt-null-checksums is required; the runner will defer checksum writes until all pending migrations commit." : "",
        adoption && !adoption.ok ? adoption.error : "",
        ...verified.errors,
      ].filter(Boolean).join(" "),
    });
  }

  findings.push({ check: "neon_auth", ok: authUserExists, severity: "BLOCKER", detail: authUserExists ? "Neon Managed Auth user table exists." : 'neon_auth."user" is missing.' });

  if (sourceHas(12)) {
    findings.push({
      check: "app_owner_identity",
      ok: ownerIdentityExists === true,
      severity: "BLOCKER",
      detail: ownerIdentityExists ? "Exact designated Neon Auth identity exists for migration 0012." : "The designated App Owner Neon Auth identity must be provisioned before migration 0012.",
    });
    const ownerMigrationApplied = appliedHas(12);
    findings.push({
      check: "app_owner_authority_table",
      ok: ownerMigrationApplied ? ownerAuthorityTableExists === true : ownerAuthorityTableExists === false,
      severity: "BLOCKER",
      detail: ownerMigrationApplied
        ? (ownerAuthorityTableExists ? "App Owner authority table exists." : "Migration 0012 is recorded but public.app_owner_authorities is missing.")
        : (ownerAuthorityTableExists ? "App Owner authority table exists before migration 0012 is recorded; reconcile partial schema drift." : "App Owner authority table will be created transactionally by migration 0012."),
    });
    findings.push({
      check: "app_owner_authority",
      ok: ownerMigrationApplied ? ownerAuthorityExists === true : true,
      severity: "BLOCKER",
      detail: ownerMigrationApplied
        ? (ownerAuthorityExists ? "Exact primary_owner authority is provisioned." : "Migration 0012 is recorded but the designated primary_owner authority row is missing.")
        : "The primary_owner authority row will be created by migration 0012 after the designated Auth identity exists.",
    });
    findings.push({
      check: "owner_bootstrap_prerequisites",
      ok: bootstrapPrerequisitesOk === true,
      severity: "BLOCKER",
      detail: bootstrapPrerequisitesOk
        ? "Profiles, user_roles and single-role constraint are present; Owner singleton index is checked once migration 0012 has created its table."
        : "Base profile/role tables, single-role constraint, or an existing Owner singleton index are missing.",
    });
  }

  for (const required of REQUIRED_ROLES) {
    if (!sourceHas(required.requiredFromVersion)) continue;
    const role = roles.find((item) => item.rolname === required.name);
    const safe = Boolean(role)
      && role.rolcanlogin === required.login
      && !role.rolsuper && !role.rolcreatedb && !role.rolcreaterole
      && !role.rolreplication && !role.rolbypassrls
      && (required.login || !role.rolinherit);
    const mustExistNow = required.createdInVersion === null || latestAppliedVersion >= required.createdInVersion;
    const ok = role ? safe : !mustExistNow;
    const severity = role && !safe || (!role && mustExistNow) ? "BLOCKER" : "READINESS";
    findings.push({
      check: `role:${required.name}`,
      ok,
      severity,
      detail: !role
        ? (mustExistNow ? "Required role is missing." : `Migration ${String(required.createdInVersion).padStart(4, "0")} will create this restricted NOLOGIN role.`)
        : safe ? "Role exists with expected login and restricted attributes." : "Role attributes do not match the least-privilege expectation.",
    });
  }

  if (sourceHas(15)) {
    const statusRole = roles.find((item) => item.rolname === STATUS_READER_ROLE);
    const statusRoleSafe = Boolean(statusRole) && !statusRole.rolcanlogin && !statusRole.rolsuper
      && !statusRole.rolcreatedb && !statusRole.rolcreaterole && !statusRole.rolreplication
      && !statusRole.rolbypassrls && !statusRole.rolinherit;
    const statusMigrationApplied = latestAppliedVersion >= 15;
    const statusRoleOk = statusReaderRoleExists ? statusRoleSafe : !statusMigrationApplied;
    findings.push({
      check: "migration_status_reader",
      ok: statusReaderRoleExists && statusRoleSafe && statusFunctionExists,
      severity: statusReaderRoleExists && !statusRoleSafe || (statusMigrationApplied && !statusRoleOk) ? "BLOCKER" : "READINESS",
      detail: statusReaderRoleExists && statusRoleSafe && statusFunctionExists
        ? "Migration status reader and function are installed."
        : statusMigrationApplied ? "Migration 0015 is recorded but its status reader role/function is missing or unsafe." : "Migration 0015 will create the dedicated status reader role and function.",
    });
    findings.push({
      check: "migration_status_function_security",
      ok: statusFunctionSecurityOk === true,
      severity: statusFunctionExists && statusFunctionSecurityOk !== true || (statusMigrationApplied && !statusFunctionExists) ? "BLOCKER" : "READINESS",
      detail: statusFunctionSecurityOk === true
        ? "Function owner, SECURITY DEFINER, fixed search_path, ACL, table/schema grants and role membership match least privilege."
        : statusMigrationApplied ? "Migration 0015 is recorded but the function is missing or fails its security audit." : "Migration 0015 will install the fixed-search_path SECURITY DEFINER read function.",
    });
  }

  findings.push({ check: "source_head", ok: latestAppliedVersion === latestSourceVersion, severity: "READINESS", detail: `Source latest v${latestSourceVersion}; database latest v${latestAppliedVersion}; pending source migrations: ${Math.max(0, latestSourceVersion - latestAppliedVersion)}.` });

  const blockers = findings.filter((item) => !item.ok && item.severity === "BLOCKER");
  const readiness = findings.filter((item) => !item.ok && item.severity === "READINESS");
  return { ok: blockers.length === 0 && readiness.length === 0, canApply: blockers.length === 0, blockerCount: blockers.length, readinessCount: readiness.length, latestSourceVersion, latestAppliedVersion, findings };
}

async function loadSource() {
  const files = (await readdir(MIGRATIONS_DIR)).filter((name) => name.endsWith(".sql")).sort();
  return Promise.all(files.map(async (filename) => {
    const sql = await readFile(path.join(MIGRATIONS_DIR, filename), "utf8");
    const match = /^(\d{4})_([a-z0-9_]+)\.sql$/.exec(filename);
    if (!match) throw new Error(`Invalid migration filename: ${filename}`);
    return { version: Number(match[1]), name: match[2], filename, sql, checksum_sha256: createHash("sha256").update(sql, "utf8").digest("hex") };
  }));
}

async function main() {
  const targetVersion = parseTargetVersion(process.argv.slice(2));
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required for Development preflight.");
  const source = await loadSource();
  const require = createRequire(path.join(ROOT, "backend", "neon-function", "package.json"));
  const { Client } = require("pg");
  const client = new Client({ connectionString, application_name: "smh-read-only-migration-preflight" });
  await client.connect();
  let transactionOpen = false;
  try {
    await client.query("BEGIN READ ONLY");
    transactionOpen = true;
    const targetResult = await client.query(`SELECT current_setting('neon.project_id', true) AS project_id, current_setting('neon.branch_id', true) AS branch_id, current_database() AS database_name`);
    const identity = { projectId: targetResult.rows[0]?.project_id, branchId: targetResult.rows[0]?.branch_id, databaseName: targetResult.rows[0]?.database_name };
    const expected = {
      projectId: process.env.SMH_EXPECTED_NEON_PROJECT_ID,
      branchId: process.env.SMH_EXPECTED_NEON_BRANCH_ID,
      databaseName: process.env.SMH_EXPECTED_DATABASE_NAME,
    };
    const targetCheck = validateDatabaseTargetIdentity(identity, expected);
    if (!targetCheck.ok) throw new Error(`Preflight target identity check failed: ${targetCheck.error}`);
    const objects = await client.query(`SELECT to_regclass('neon_auth."user"') AS auth_user, to_regclass('public.schema_migrations') AS history, to_regclass('public.app_owner_authorities') AS owner_authorities, to_regclass('public.profiles') AS profiles, to_regclass('public.user_roles') AS user_roles, to_regprocedure('private.get_migration_status()') AS status_function`);
    const authUserExists = Boolean(objects.rows[0].auth_user);
    const historyExists = Boolean(objects.rows[0].history);
    const ownerTableExists = Boolean(objects.rows[0].owner_authorities);
    const baseTablesExist = Boolean(objects.rows[0].profiles && objects.rows[0].user_roles);
    const bootstrapChecks = baseTablesExist ? await client.query("SELECT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.user_roles'::regclass AND conname = 'user_roles_one_role_per_user' AND contype = 'u') AS single_role_constraint, EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'app_owner_authorities' AND indexname = 'app_owner_singleton_idx') AS owner_singleton_index") : { rows: [{ single_role_constraint: false, owner_singleton_index: false }] };
    const bootstrapPrerequisitesOk = baseTablesExist
      && bootstrapChecks.rows[0]?.single_role_constraint === true
      && (!ownerTableExists || bootstrapChecks.rows[0]?.owner_singleton_index === true);
    const checksumColumnExists = historyExists && (await client.query(`SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='schema_migrations' AND column_name='checksum_sha256'`)).rowCount === 1;
    const history = historyExists ? (await client.query(checksumColumnExists
      ? "SELECT version, name, checksum_sha256 FROM public.schema_migrations ORDER BY version"
      : "SELECT version, name FROM public.schema_migrations ORDER BY version")).rows : [];
    const roleNames = [...REQUIRED_ROLES.map((role) => role.name), STATUS_READER_ROLE];
    const roles = (await client.query("SELECT rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolinherit FROM pg_roles WHERE rolname = ANY($1::text[])", [roleNames])).rows;
    let ownerIdentityExists = false;
    if (authUserExists) {
      const identity = await client.query(`SELECT EXISTS (SELECT 1 FROM neon_auth."user" WHERE lower(email) = lower('sangfa727@gmail.com')) AS present`);
      ownerIdentityExists = identity.rows[0]?.present === true;
    }
    let ownerAuthorityExists = false;
    if (ownerIdentityExists && ownerTableExists) {
      const owner = await client.query(`SELECT EXISTS (SELECT 1 FROM neon_auth."user" u JOIN public.app_owner_authorities a ON a.user_id = u.id WHERE lower(u.email) = lower('sangfa727@gmail.com') AND a.authority_key = 'primary_owner') AS present`);
      ownerAuthorityExists = owner.rows[0]?.present === true;
    }
    let statusFunctionSecurityOk = false;
    if (objects.rows[0].status_function) {
      const security = await client.query(`
        SELECT
          owner.rolname = 'smh_migration_status_reader' AS owner_is_reader,
          p.prosecdef AS security_definer,
          COALESCE(p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp'], false) AS fixed_search_path,
          NOT EXISTS (
            SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
            WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
          ) AS public_execute_revoked,
          EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl WHERE acl.grantee = (SELECT oid FROM pg_roles WHERE rolname = 'smh_api_runtime') AND acl.privilege_type = 'EXECUTE') AS runtime_execute,
          NOT EXISTS (
            SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
            WHERE acl.privilege_type = 'EXECUTE'
              AND acl.grantee NOT IN (p.proowner, COALESCE((SELECT oid FROM pg_roles WHERE rolname = 'smh_api_runtime'), -1))
          ) AS no_unexpected_execute_grants,
          CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smh_migration_status_reader') THEN has_schema_privilege('smh_migration_status_reader', 'private', 'USAGE') ELSE false END AS reader_schema_usage,
          CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smh_migration_status_reader') THEN NOT has_schema_privilege('smh_migration_status_reader', 'private', 'CREATE') ELSE false END AS reader_schema_create_revoked,
          CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smh_migration_status_reader') THEN has_table_privilege('smh_migration_status_reader', 'public.schema_migrations', 'SELECT') ELSE false END AS reader_history_select,
          CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'smh_migration_status_reader') THEN NOT (
            has_table_privilege('smh_migration_status_reader', 'public.schema_migrations', 'INSERT')
            OR has_table_privilege('smh_migration_status_reader', 'public.schema_migrations', 'UPDATE')
            OR has_table_privilege('smh_migration_status_reader', 'public.schema_migrations', 'DELETE')
            OR has_table_privilege('smh_migration_status_reader', 'public.schema_migrations', 'TRUNCATE')
            OR has_table_privilege('smh_migration_status_reader', 'public.schema_migrations', 'REFERENCES')
            OR has_table_privilege('smh_migration_status_reader', 'public.schema_migrations', 'TRIGGER')
          ) ELSE false END AS reader_no_write_privileges,
          COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
              'granted_role', granted.rolname,
              'member_role', member.rolname,
              'grantor_role', grantor.rolname,
              'admin_option', m.admin_option,
              'inherit_option', m.inherit_option,
              'set_option', m.set_option
            ))
            FROM pg_auth_members m
            JOIN pg_roles granted ON granted.oid = m.roleid
            JOIN pg_roles member ON member.oid = m.member
            JOIN pg_roles grantor ON grantor.oid = m.grantor
            WHERE granted.rolname = 'smh_migration_status_reader'
               OR member.rolname = 'smh_migration_status_reader'
          ), '[]'::jsonb) AS reader_memberships
        FROM pg_proc p
        JOIN pg_roles owner ON owner.oid = p.proowner
        WHERE p.oid = 'private.get_migration_status()'::regprocedure
      `);
      const s = security.rows[0];
      const { reader_memberships: readerMemberships = [], ...securityChecks } = s ?? {};
      statusFunctionSecurityOk = Boolean(s)
        && Object.values(securityChecks).every((value) => value === true)
        && isSafeStatusReaderMemberships(readerMemberships);
    }
    const report = buildPreflightReport({
      source, identity, expected, authUserExists, ownerIdentityExists,
      ownerAuthorityTableExists: ownerTableExists, ownerAuthorityExists,
      historyExists, checksumColumnExists, history, roles,
      statusFunctionExists: Boolean(objects.rows[0].status_function),
      statusReaderRoleExists: roles.some((role) => role.rolname === STATUS_READER_ROLE),
      bootstrapPrerequisitesOk, statusFunctionSecurityOk,
      allowNullChecksumAdoption: process.argv.includes("--allow-null-checksum-adoption"),
      targetVersion,
    });
    await client.query("COMMIT");
    transactionOpen = false;
    console.log(JSON.stringify({ mode: "READ_ONLY", target: { projectId: identity.projectId, branchId: identity.branchId, databaseName: identity.databaseName }, ...report }, null, 2));
    const applyGate = process.argv.includes("--for-apply");
    if (applyGate ? !report.canApply : !report.ok) process.exitCode = 2;
  } catch (error) {
    if (transactionOpen) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
