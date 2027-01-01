import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { validateMigrationFiles } from "./validate-migrations.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATIONS_DIR = path.join(ROOT, "db", "migrations");
const LOCK_KEY = "731946205";

export async function rollbackAndRethrow(client, originalError, operation) {
  try {
    await client.query("ROLLBACK");
  } catch (rollbackError) {
    const originalMessage = originalError instanceof Error ? originalError.message : String(originalError);
    const rollbackMessage = rollbackError instanceof Error ? rollbackError.message : String(rollbackError);
    throw new AggregateError(
      [originalError, rollbackError],
      `${operation} failed and ROLLBACK also failed; transaction state is uncertain. Original error: ${originalMessage}. Rollback error: ${rollbackMessage}`,
      { cause: originalError },
    );
  }
  const message = originalError instanceof Error ? originalError.message : String(originalError);
  throw new Error(`${operation} failed and was rolled back: ${message}`, { cause: originalError });
}

export function validateDatabaseTargetIdentity(actual, expected) {
  const fields = ["projectId", "branchId", "databaseName"];
  const envNames = {
    projectId: "SMH_EXPECTED_NEON_PROJECT_ID",
    branchId: "SMH_EXPECTED_NEON_BRANCH_ID",
    databaseName: "SMH_EXPECTED_DATABASE_NAME",
  };
  for (const field of fields) {
    if (typeof expected?.[field] !== "string" || expected[field].trim() === "") {
      return { ok: false, error: `Missing required target guard ${envNames[field]}.` };
    }
    if (typeof actual?.[field] !== "string" || actual[field].trim() === "") {
      return { ok: false, error: `Connected database did not report ${field}; refusing to continue.` };
    }
    if (actual[field] !== expected[field]) {
      return { ok: false, error: `Database target mismatch for ${field}: expected "${expected[field]}", connected "${actual[field]}".` };
    }
  }
  return { ok: true, error: null };
}

// Normalize SQL line endings before hashing so Windows CRLF and Unix LF
// checkouts produce the same canonical SHA-256 fingerprint.
export function sha256(sql) {
  const normalizedSql = sql.replace(/\r\n?/g, "\n");
  return createHash("sha256").update(normalizedSql, "utf8").digest("hex");
}

function sha256WindowsLineEndings(sql) {
  const normalizedSql = sql.replace(/\r\n?/g, "\n");
  return createHash("sha256").update(normalizedSql.replace(/\n/g, "\r\n"), "utf8").digest("hex");
}

export function verifyAppliedChecksums(source, appliedRows) {
  const errors = [];
  const sourceByVersion = new Map(source.map((m) => [m.version, m]));
  for (const row of appliedRows) {
    const version = Number(row.version);
    const migration = sourceByVersion.get(version);
    if (!migration) continue; // planMigrations reports unknown versions.
    const actual = row.checksum_sha256;
    if (!/^[a-f0-9]{64}$/.test(String(actual ?? ""))) {
      errors.push(`Migration ${version} has no valid stored SHA-256 checksum; history requires explicit checksum adoption`);
      continue;
    }
    const expected = migration.checksum_sha256 ?? sha256(migration.sql);
    const windowsExpected = typeof migration.sql === "string" ? sha256WindowsLineEndings(migration.sql) : null;
    if (actual !== expected && actual !== windowsExpected) {
      errors.push(`Migration ${version} checksum drift: database=${actual}, source=${expected}`);
    }
  }
  return { ok: errors.length === 0, errors };
}

export function validateChecksumAdoptionFlags(apply, adoptChecksums, adoptNullChecksums) {
  if (adoptChecksums && adoptNullChecksums) {
    return { ok: false, error: "Choose only one checksum adoption mode." };
  }
  if (adoptChecksums && !apply) {
    return { ok: false, error: "--adopt-checksums is valid only together with --apply" };
  }
  if (adoptNullChecksums && !apply) {
    return { ok: false, error: "--adopt-null-checksums is valid only together with --apply" };
  }
  return { ok: true, error: null };
}

export function validateNullChecksumAdoptionAvailability(checksumColumnExists, appliedRows, requested) {
  if (!requested) return { ok: true, error: null };
  if (!checksumColumnExists) {
    return { ok: false, error: "--adopt-null-checksums requires public.schema_migrations.checksum_sha256 to exist." };
  }
  if (appliedRows.length === 0) {
    return { ok: false, error: "--adopt-null-checksums requires existing applied migration history." };
  }
  return { ok: true, error: null };
}

export function checksumBackfillMigrations(migrationVersion, source) {
  return migrationVersion === 5
    ? source.filter((migration) => migration.version <= 5)
    : source.filter((migration) => migration.version === migrationVersion);
}

export function validateNullChecksumAdoptionTarget(targetVersion, requested) {
  if (requested && targetVersion !== null && (!Number.isSafeInteger(targetVersion) || targetVersion < 1)) {
    return { ok: false, error: "--target-version must be a positive safe integer when adopting NULL checksums." };
  }
  return { ok: true, error: null };
}

export function validateNullChecksumAdoption(source, appliedRows, plan, adoptChecksums) {
  const missing = appliedRows.filter((row) => row.checksum_sha256 == null);
  if (missing.length === 0) {
    return adoptChecksums
      ? { ok: false, rows: [], deferred: false, error: "No NULL checksums are available for adoption." }
      : { ok: true, rows: [], deferred: false, error: null };
  }
  if (!adoptChecksums) {
    return { ok: false, rows: [], deferred: false, error: "Applied migrations have NULL checksums; review historical SQL, then rerun with --apply --adopt-null-checksums." };
  }
  const sourceByVersion = new Map(source.map((migration) => [migration.version, migration]));
  const rows = [];
  for (const row of missing) {
    const migration = sourceByVersion.get(Number(row.version));
    if (!migration || migration.name !== String(row.name)) {
      return { ok: false, rows: [], deferred: false, error: `Cannot adopt checksum for migration ${row.version}: matching source is missing or name differs.` };
    }
    rows.push({ version: migration.version, checksum_sha256: migration.checksum_sha256 ?? sha256(migration.sql) });
  }
  return { ok: true, rows, deferred: plan.pending.length > 0, error: null };
}

export function validateLegacyChecksumAdoption(plan, adoptChecksums) {
  if (!adoptChecksums) {
    return {
      ok: false,
      error: "Legacy migration history has no checksums. Review historical SQL, then rerun with --apply --adopt-checksums.",
    };
  }

  // Migration 0005 must be reached in this same ordered run. Earlier pending
  // migrations (for example 0004 on a v1-v3 database) run first without hashes;
  // 0005 then adds the column and baselines every recorded migration atomically.
  const checksumMigration = plan.pending.find((migration) => migration.version === 5);
  if (
    !checksumMigration ||
    checksumMigration.name !== "migration_checksums" ||
    plan.pending.some((migration) => migration.version > 5)
  ) {
    return {
      ok: false,
      error: "Checksum adoption is allowed only when migration 0005 is pending and no later migration is included.",
    };
  }

  return { ok: true, error: null };
}

export function parseTargetVersion(argv) {
  const flags = argv.filter((arg) => arg === "--target-version" || arg.startsWith("--target-version="));
  if (flags.length > 1) throw new Error("--target-version may be specified only once");
  if (flags.length === 0) return null;
  const flag = flags[0];
  const value = flag.startsWith("--target-version=") ? flag.slice("--target-version=".length) : "";
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error("Use --target-version=<positive-safe-integer>");
  }
  const version = Number(value);
  if (!Number.isSafeInteger(version)) throw new Error("--target-version must be a positive safe integer");
  return version;
}

export function planSourceListing(source, targetVersion = null) {
  return planMigrations(source, [], targetVersion);
}

export function planMigrations(source, appliedRows, targetVersion = null) {
  const errors = [];
  if (targetVersion !== null && (!Number.isSafeInteger(targetVersion) || targetVersion < 1)) {
    return { ok: false, errors: ["Target migration version must be a positive safe integer"], pending: [] };
  }
  const selectedSource = targetVersion === null
    ? source
    : source.filter((migration) => migration.version <= targetVersion);
  if (targetVersion !== null && !source.some((migration) => migration.version === targetVersion)) {
    return { ok: false, errors: [`Target migration version ${targetVersion} does not exist in source`], pending: [] };
  }
  const applied = new Map();
  for (const row of appliedRows) {
    const version = Number(row.version);
    if (!Number.isSafeInteger(version) || version < 1 || applied.has(version)) {
      errors.push(`Invalid or duplicate applied migration version: ${row.version}`);
      continue;
    }
    applied.set(version, String(row.name));
  }
  const sourceByVersion = new Map(source.map((m) => [m.version, m]));
  const highestApplied = applied.size ? Math.max(...applied.keys()) : 0;
  if (targetVersion !== null && highestApplied > targetVersion) {
    errors.push(`Database history already includes migration ${highestApplied}, beyond requested target ${targetVersion}`);
  }
  for (let version = 1; version <= highestApplied; version++) {
    if (!applied.has(version)) errors.push(`Applied migration history has a gap at version ${version}`);
  }
  for (const [version, name] of applied) {
    const file = sourceByVersion.get(version);
    if (!file) errors.push(`Database has unknown migration version ${version}; source file is missing`);
    else if (file.name !== name) errors.push(`Migration ${version} name drift: database="${name}", source="${file.name}"`);
  }
  const pending = selectedSource.filter((m) => !applied.has(m.version));
  for (let i = 0; i < pending.length; i++) {
    if (pending[i].version !== highestApplied + i + 1) {
      errors.push(`Pending migration sequence is not contiguous at version ${pending[i].version}`);
      break;
    }
  }
  return { ok: errors.length === 0, errors, pending };
}

async function loadSource() {
  const filenames = (await readdir(MIGRATIONS_DIR)).filter((name) => name.endsWith(".sql")).sort();
  const entries = await Promise.all(filenames.map(async (name) => ({
    name, sql: await readFile(path.join(MIGRATIONS_DIR, name), "utf8"),
  })));
  const validation = validateMigrationFiles(entries);
  if (!validation.ok) throw new Error(validation.errors.join("\n"));
  return entries.map((entry) => {
    const match = /^(\d{4})_([a-z0-9_]+)\.sql$/.exec(entry.name);
    return { version: Number(match[1]), name: match[2], filename: entry.name, sql: entry.sql, checksum_sha256: sha256(entry.sql) };
  });
}

async function main() {
  const apply = process.argv.includes("--apply");
  const adoptChecksums = process.argv.includes("--adopt-checksums");
  const adoptNullChecksums = process.argv.includes("--adopt-null-checksums");
  const targetVersion = parseTargetVersion(process.argv.slice(2));
  const nullAdoptionTarget = validateNullChecksumAdoptionTarget(targetVersion, adoptNullChecksums);
  if (!nullAdoptionTarget.ok) throw new Error(nullAdoptionTarget.error);
  if (!apply) console.log("DRY RUN — pass --apply to execute pending migrations.");
  const adoptionFlags = validateChecksumAdoptionFlags(apply, adoptChecksums, adoptNullChecksums);
  if (!adoptionFlags.ok) throw new Error(adoptionFlags.error);
  const connectionString = process.env.DATABASE_URL;
  if (apply && !connectionString) throw new Error("DATABASE_URL is required with --apply");
  if (adoptNullChecksums && !connectionString) {
    throw new Error("--adopt-null-checksums requires DATABASE_URL so applied migration history can be inspected.");
  }
  const source = await loadSource();
  if (!connectionString) {
    const sourcePlan = planSourceListing(source, targetVersion);
    if (!sourcePlan.ok) throw new Error("Invalid source migration target:\n" + sourcePlan.errors.join("\n"));
    for (const migration of sourcePlan.pending) console.log(`SOURCE ${migration.version}: ${migration.filename} sha256=${migration.checksum_sha256}`);
    if (targetVersion !== null) console.log(`Source target: ${targetVersion}`);
    return;
  }

  const require = createRequire(path.join(ROOT, "backend", "neon-function", "package.json"));
  const { Client } = require("pg");
  const client = new Client({ connectionString, application_name: "smh-migration-runner" });
  await client.connect();
  let locked = false;
  try {
    const targetIdentity = await client.query(
      `SELECT
        current_setting('neon.project_id', true) AS project_id,
        current_setting('neon.branch_id', true) AS branch_id,
        current_database() AS database_name`,
    );
    const expectedTarget = {
      projectId: process.env.SMH_EXPECTED_NEON_PROJECT_ID,
      branchId: process.env.SMH_EXPECTED_NEON_BRANCH_ID,
      databaseName: process.env.SMH_EXPECTED_DATABASE_NAME,
    };
    const actualTarget = {
      projectId: targetIdentity.rows[0]?.project_id,
      branchId: targetIdentity.rows[0]?.branch_id,
      databaseName: targetIdentity.rows[0]?.database_name,
    };
    const targetValidation = validateDatabaseTargetIdentity(actualTarget, expectedTarget);
    if (!targetValidation.ok) throw new Error(`Migration target identity check failed: ${targetValidation.error}`);
    console.log(`Verified Neon target: project=${actualTarget.projectId}, branch=${actualTarget.branchId}, database=${actualTarget.databaseName}`);
    await client.query("SELECT pg_advisory_lock($1::bigint)", [LOCK_KEY]);
    locked = true;
    const prerequisites = await client.query(
      `SELECT to_regclass('neon_auth."user"') AS auth_user, to_regclass('public.schema_migrations') AS history`,
    );
    if (!prerequisites.rows[0].auth_user) throw new Error('Neon Managed Auth prerequisite missing: neon_auth."user"');

    const hasHistory = Boolean(prerequisites.rows[0].history);
    const checksumColumn = hasHistory ? await client.query(
      `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'schema_migrations' AND column_name = 'checksum_sha256'`,
    ) : { rows: [] };
    const checksumsEnabled = checksumColumn.rows.length === 1;
    const history = hasHistory
      ? await client.query(checksumsEnabled
        ? "SELECT version, name, checksum_sha256 FROM public.schema_migrations ORDER BY version"
        : "SELECT version, name FROM public.schema_migrations ORDER BY version")
      : { rows: [] };
    const nullAdoptionAvailability = validateNullChecksumAdoptionAvailability(checksumsEnabled, history.rows, adoptNullChecksums);
    if (!nullAdoptionAvailability.ok) throw new Error(nullAdoptionAvailability.error);
    const plan = planMigrations(source, history.rows, targetVersion);
    if (!plan.ok) throw new Error("Migration history drift detected:\n" + plan.errors.join("\n"));

    let deferredNullAdoption = [];
    if (checksumsEnabled) {
      const nullAdoption = validateNullChecksumAdoption(source, history.rows, plan, adoptNullChecksums);
      if (!nullAdoption.ok) throw new Error(nullAdoption.error);
      const verified = verifyAppliedChecksums(source, history.rows.filter((row) => row.checksum_sha256 != null));
      if (!verified.ok) throw new Error("Migration checksum verification failed:\n" + verified.errors.join("\n"));
      if (nullAdoption.rows.length > 0) {
        console.log(`NULL checksums eligible for explicit adoption: ${nullAdoption.rows.map((row) => row.version).join(", ")}`);
        if (nullAdoption.deferred) {
          deferredNullAdoption = nullAdoption.rows;
          console.log("Checksum adoption deferred until every pending source migration commits.");
        } else if (apply) {
          await client.query("BEGIN");
          try {
            for (const row of nullAdoption.rows) {
              const updated = await client.query(
                "UPDATE public.schema_migrations SET checksum_sha256 = $2 WHERE version = $1 AND checksum_sha256 IS NULL RETURNING version, checksum_sha256",
                [row.version, row.checksum_sha256],
              );
              if (updated.rowCount !== 1 || updated.rows[0]?.checksum_sha256 !== row.checksum_sha256) {
                throw new Error(`Checksum adoption postcondition failed for migration ${row.version}`);
              }
            }
            await client.query("COMMIT");
            console.log(`ADOPTED NULL checksums for ${nullAdoption.rows.length} applied migration(s).`);
          } catch (error) {
            await rollbackAndRethrow(client, error, "NULL checksum adoption");
          }
        }
      }
    } else if (history.rows.length > 0) {
      const adoption = validateLegacyChecksumAdoption(plan, adoptChecksums);
      if (!adoption.ok) throw new Error(adoption.error);
    } else if (adoptChecksums) {
      throw new Error("Do not use --adopt-checksums on a clean database; a clean install establishes checksums automatically.");
    }

    console.log(`Applied: ${history.rows.length}; pending: ${plan.pending.length}${targetVersion === null ? "" : `; target: ${targetVersion}`}`);
    for (const migration of plan.pending) console.log(`PENDING ${migration.version}: ${migration.filename}`);
    if (!apply || plan.pending.length === 0) return;

    for (const migration of plan.pending) {
      await client.query("BEGIN");
      try {
        await client.query(migration.sql);
        const columnCheck = await client.query(
          `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'schema_migrations' AND column_name = 'checksum_sha256'`,
        );
        if (columnCheck.rows.length === 1) {
          if (migration.version === 5) {
            // Migration 0005 introduces the checksum column; baseline history through v5.
            for (const applied of checksumBackfillMigrations(migration.version, source)) {
              await client.query(
                "UPDATE public.schema_migrations SET checksum_sha256 = $2 WHERE version = $1 AND checksum_sha256 IS NULL",
                [applied.version, applied.checksum_sha256],
              );
            }
          } else {
            // Later migrations must not silently adopt NULL checksums from earlier versions.
            for (const applied of checksumBackfillMigrations(migration.version, source)) {
              await client.query(
                "UPDATE public.schema_migrations SET checksum_sha256 = $2 WHERE version = $1 AND checksum_sha256 IS NULL",
                [applied.version, applied.checksum_sha256],
              );
            }
          }
        }
        const verify = await client.query(
          "SELECT name" + (columnCheck.rows.length === 1 ? ", checksum_sha256" : "") + " FROM public.schema_migrations WHERE version = $1",
          [migration.version],
        );
        if (verify.rows.length !== 1 || verify.rows[0].name !== migration.name) {
          throw new Error(`Migration ${migration.version} did not record its exact expected history row`);
        }
        if (columnCheck.rows.length === 1 && verify.rows[0].checksum_sha256 !== migration.checksum_sha256) {
          throw new Error(`Migration ${migration.version} checksum was not recorded correctly`);
        }
        await client.query("COMMIT");
        console.log(`APPLIED ${migration.version}: ${migration.filename}`);
      } catch (error) {
        await rollbackAndRethrow(client, error, `Migration ${migration.version}`);
      }
    }

    if (deferredNullAdoption.length > 0) {
      await client.query("BEGIN");
      try {
        // Lock and re-read the complete history inside the adoption transaction
        // so an out-of-band writer cannot race the final preconditions.
        const finalHistory = await client.query(
          "SELECT version, name, checksum_sha256 FROM public.schema_migrations ORDER BY version FOR UPDATE",
        );
        const finalPlan = planMigrations(source, finalHistory.rows, targetVersion);
        if (!finalPlan.ok || finalPlan.pending.length > 0) {
          throw new Error("Deferred NULL checksum adoption aborted: complete source migration history is not present and contiguous.");
        }
        const finalVerified = verifyAppliedChecksums(source, finalHistory.rows.filter((row) => row.checksum_sha256 != null));
        if (!finalVerified.ok) throw new Error("Deferred checksum verification failed:\n" + finalVerified.errors.join("\n"));
        const finalMissing = finalHistory.rows.filter((row) => row.checksum_sha256 == null);
        const expectedVersions = new Set(deferredNullAdoption.map((row) => row.version));
        if (finalMissing.length !== expectedVersions.size
          || finalMissing.some((row) => !expectedVersions.has(Number(row.version)))) {
          throw new Error("Deferred NULL checksum adoption aborted: NULL checksum rows changed during migration execution.");
        }
        for (const row of deferredNullAdoption) {
          const updated = await client.query(
            "UPDATE public.schema_migrations SET checksum_sha256 = $2 WHERE version = $1 AND checksum_sha256 IS NULL RETURNING version, checksum_sha256",
            [row.version, row.checksum_sha256],
          );
          if (updated.rowCount !== 1 || updated.rows[0]?.checksum_sha256 !== row.checksum_sha256) {
            throw new Error(`Deferred checksum adoption postcondition failed for migration ${row.version}`);
          }
        }
        await client.query("COMMIT");
        console.log(`ADOPTED NULL checksums for ${deferredNullAdoption.length} applied migration(s) after all source migrations.`);
      } catch (error) {
        await rollbackAndRethrow(client, error, "Deferred NULL checksum adoption");
      }
    }
  } finally {
    if (locked) await client.query("SELECT pg_advisory_unlock($1::bigint)", [LOCK_KEY]).catch(() => {});
    await client.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
