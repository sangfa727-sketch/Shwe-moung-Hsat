# Strict Migration Runner

Use only against a reviewed Neon Development disposable branch until a separate approval authorizes another target.

- `npm run migrations:check` validates source filenames and embedded history metadata.
- `npm run migrations:dry-run` lists pending migrations; with `DATABASE_URL`, it also checks Neon Auth prerequisite, database history, and all adopted migration checksums without executing SQL.
- `npm run migrations:apply` requires `DATABASE_URL` and applies pending migrations one-by-one in transactions.
- Migration 0005 adds `schema_migrations.checksum_sha256`. The runner stores SHA-256 over each exact UTF-8 SQL file and verifies every applied migration on subsequent runs.

Legacy checksum adoption:
- Existing databases with migration history 1–4 have no historical fingerprints. The runner refuses to continue until the operator has reviewed the current historical SQL files and explicitly runs `node scripts/run-migrations.mjs --apply --adopt-checksums`.
- Adoption is permitted only when migration 0005 is the next pending migration. It records the current source fingerprints for all applied migrations 1–5 in the same transaction as migration 0005.
- This establishes a baseline from the reviewed files at adoption time; it cannot prove that the historical files were never modified before adoption. Never use adoption to bypass a checksum mismatch after checksums already exist.
- Clean installs do not need the adoption flag; migration 0005 fingerprints all migrations during the normal run.

Safety behavior:
- Uses a PostgreSQL advisory lock to prevent concurrent runners.
- Requires Neon Managed Auth's `neon_auth.user` table.
- Supports a genuinely clean schema with no `public.schema_migrations` table yet (migration 0001 creates it).
- Rejects unknown versions, filename/history name drift, duplicate versions, non-contiguous pending migrations, missing checksums after adoption, and checksum drift.
- Each migration must record exactly its expected version/name and checksum before commit; failures roll back that migration.
- No credentials are stored in the repository. The connection string must be supplied securely by the operator.

Limitations:
- Checksums detect source-file drift after the baseline has been established. They do not prove live schema equivalence or protect against a privileged database operator altering both migration SQL and stored checksum.
- The runner does not provision roles/grants, apply the separate provisioning artifact, configure Auth, enable RLS, or deploy the Function.
- Migration 0003 is not intrinsically rerunnable; the runner skips it only when its exact history row already exists. A partial/manual schema change without the matching history row must fail preflight/rehearsal rather than be blindly retried.
- First-run migration 0001 requires the selected migration identity to have the required schema/extension permissions. Verify this on a disposable branch before use.
