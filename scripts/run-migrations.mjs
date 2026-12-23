import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { validateMigrationFiles } from "./validate-migrations.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATIONS_DIR = path.join(ROOT, "db", "migrations");
const LOCK_KEY = "731946205";

export function planMigrations(source, appliedRows) {
  const errors = [];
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
  for (const [version, name] of applied) {
    const file = sourceByVersion.get(version);
    if (!file) errors.push(`Database has unknown migration version ${version}; source file is missing`);
    else if (file.name !== name) errors.push(`Migration ${version} name drift: database="${name}", source="${file.name}"`);
  }
  const pending = source.filter((m) => !applied.has(m.version));
  const highestApplied = applied.size ? Math.max(...applied.keys()) : 0;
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
    return { version: Number(match[1]), name: match[2], filename: entry.name, sql: entry.sql };
  });
}

async function main() {
  const apply = process.argv.includes("--apply");
  if (!apply) console.log("DRY RUN — pass --apply to execute pending migrations.");
  const connectionString = process.env.DATABASE_URL;
  if (apply && !connectionString) throw new Error("DATABASE_URL is required with --apply");
  const source = await loadSource();
  if (!connectionString) {
    for (const migration of source) console.log(`SOURCE ${migration.version}: ${migration.filename}`);
    return;
  }

  const require = createRequire(path.join(ROOT, "backend", "neon-function", "package.json"));
  const { Client } = require("pg");
  const client = new Client({ connectionString, application_name: "smh-migration-runner" });
  await client.connect();
  let locked = false;
  try {
    await client.query("SELECT pg_advisory_lock($1::bigint)", [LOCK_KEY]);
    locked = true;
    const prerequisites = await client.query(
      `SELECT to_regclass('neon_auth."user"') AS auth_user, to_regclass('public.schema_migrations') AS history`,
    );
    if (!prerequisites.rows[0].auth_user) throw new Error('Neon Managed Auth prerequisite missing: neon_auth."user"');

    const history = prerequisites.rows[0].history
      ? await client.query("SELECT version, name FROM public.schema_migrations ORDER BY version")
      : { rows: [] };
    const plan = planMigrations(source, history.rows);
    if (!plan.ok) throw new Error("Migration history drift detected:\n" + plan.errors.join("\n"));
    console.log(`Applied: ${history.rows.length}; pending: ${plan.pending.length}`);
    for (const migration of plan.pending) console.log(`PENDING ${migration.version}: ${migration.filename}`);
    if (!apply || plan.pending.length === 0) return;

    for (const migration of plan.pending) {
      await client.query("BEGIN");
      try {
        await client.query(migration.sql);
        const verify = await client.query("SELECT name FROM public.schema_migrations WHERE version = $1", [migration.version]);
        if (verify.rows.length !== 1 || verify.rows[0].name !== migration.name) {
          throw new Error(`Migration ${migration.version} did not record its exact expected history row`);
        }
        await client.query("COMMIT");
        console.log(`APPLIED ${migration.version}: ${migration.filename}`);
      } catch (error) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${migration.version} failed and was rolled back: ${error.message}`);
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
