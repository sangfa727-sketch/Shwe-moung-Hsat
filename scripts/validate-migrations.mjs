import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATIONS_DIR = path.join(ROOT, "db", "migrations");

export function validateMigrationFiles(entries) {
  const errors = [];
  const parsed = [];

  for (const entry of entries) {
    const match = /^(\\d{4})_([a-z0-9_]+)\\.sql$/.exec(entry.name);
    if (!match) {
      errors.push(`Unexpected migration filename: ${entry.name}`);
      continue;
    }
    parsed.push({
      version: Number(match[1]),
      name: match[2],
      filename: entry.name,
      sql: entry.sql,
    });
  }

  parsed.sort((a, b) => a.version - b.version);
  const seen = new Set();

  parsed.forEach((migration, index) => {
    if (seen.has(migration.version)) {
      errors.push(`Duplicate migration version: ${migration.version}`);
    }
    seen.add(migration.version);

    const expectedVersion = index + 1;
    if (migration.version !== expectedVersion) {
      errors.push(
        `Migration sequence gap: expected ${String(expectedVersion).padStart(4, "0")}, found ${migration.filename}`,
      );
    }

    const historyInsert =
      /INSERT\\s+INTO\\s+public\\.schema_migrations\\s*\\(\\s*version\\s*,\\s*name\\s*\\)\\s*VALUES\\s*\\(\\s*(\\d+)\\s*,\\s*'([a-z0-9_]+)'\\s*\\)/gi;
    const records = [...migration.sql.matchAll(historyInsert)];

    if (records.length !== 1) {
      errors.push(
        `${migration.filename}: expected exactly one literal schema_migrations version/name insert; found ${records.length}`,
      );
    } else {
      const [, recordedVersion, recordedName] = records[0];
      if (Number(recordedVersion) !== migration.version) {
        errors.push(
          `${migration.filename}: filename version ${migration.version} does not match recorded version ${recordedVersion}`,
        );
      }
      if (recordedName !== migration.name) {
        errors.push(
          `${migration.filename}: filename name "${migration.name}" does not match recorded name "${recordedName}"`,
        );
      }
    }

    if (/(?:^|;)\\s*(BEGIN|COMMIT|ROLLBACK)\\s*;/im.test(migration.sql)) {
      errors.push(
        `${migration.filename}: transaction control is not allowed; the migration runner must own the transaction boundary`,
      );
    }
  });

  if (parsed.length === 0) errors.push("No SQL migrations found.");
  return { ok: errors.length === 0, errors, migrations: parsed.map(({ version, name, filename }) => ({ version, name, filename })) };
}

async function main() {
  const files = (await readdir(MIGRATIONS_DIR))
    .filter((name) => name.endsWith(".sql"))
    .sort();
  const entries = await Promise.all(
    files.map(async (name) => ({
      name,
      sql: await readFile(path.join(MIGRATIONS_DIR, name), "utf8"),
    })),
  );

  const result = validateMigrationFiles(entries);
  if (!result.ok) {
    console.error("Migration source validation FAILED:");
    for (const error of result.errors) console.error(`- ${error}`);
    process.exitCode = 1;
    return;
  }

  console.log(`Migration source validation passed (${result.migrations.length} files):`);
  for (const migration of result.migrations) {
    console.log(`- ${String(migration.version).padStart(4, "0")}: ${migration.name}`);
  }
  console.log("Note: this validates source naming/history metadata only; it does not prove live schema equivalence or execute SQL.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
