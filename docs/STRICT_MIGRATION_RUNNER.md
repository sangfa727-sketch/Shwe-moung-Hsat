# Strict Migration Runner

Use only against a reviewed Neon Development disposable branch until a separate approval authorizes another target.

- `npm run migrations:check` validates source filenames and embedded history metadata.
- `npm run migrations:dry-run` lists pending migrations; with `DATABASE_URL`, it also checks Neon Auth prerequisite, database history, and all adopted migration checksums without executing SQL.
- `npm run migrations:apply` requires `DATABASE_URL` and applies pending migrations one-by-one in transactions.
- Migration 0005 adds `schema_migrations.checksum_sha256`. The runner stores SHA-256 over each exact UTF-8 SQL file and verifies every applied migration on subsequent runs.

Legacy checksum adoption:
- Existing databases with legacy migration history and no checksum column require review of the exact historical SQL files and explicit execution of `node scripts/run-migrations.mjs --apply --adopt-checksums`.
- If migrations 0004 and 0005 are both pending (the current Development history is v1–v3), the runner applies 0004 first, then migration 0005 adds the checksum column and records the source fingerprints for migrations 1–5. The whole run requires the explicit adoption flag; each migration still commits in its own transaction.
- Adoption is rejected unless migration 0005 is pending and no migration after v5 is included in the same run.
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
