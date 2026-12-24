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


## Runtime provisioning (separate from migrations)

`db/provisioning/0001_profile_runtime_grants.sql` is a Development-only, privileged operator script. It is not run by `migrations:apply` and must not be treated as an application migration.

- Review the target project/branch/database and role identity before execution. Never point this artifact at Production without a separate explicit approval.
- Execute the complete file as one script/session with client stop-on-error enabled (for example, `psql -v ON_ERROR_STOP=1 -f db/provisioning/0001_profile_runtime_grants.sql`). Do not split statements or run them with autocommit between statements.
- The script owns a transaction. It revokes table-level grants on all existing public tables, revokes column-level grants on all public tables/views/foreign tables, then grants only the profile API column allowlist and the customer-role helper EXECUTE.
- Before COMMIT, catalog privilege functions assert the expected database CREATE denial, schema, table, column, and sequence ACL state. Any failed assertion aborts the transaction.
- It does not create the runtime role or manage its password/secret. Provision that identity separately through the approved secure operator process.
- It does not revoke PUBLIC function EXECUTE globally, reconcile database-level CONNECT/TEMP ACLs, or configure ALTER DEFAULT PRIVILEGES. Those privilege surfaces require separate review; the script's assertions are not a claim that every possible PostgreSQL privilege source is globally eliminated.
- Static Node tests check the provisioning contract but are not a substitute for executing the script against a disposable PostgreSQL/Neon branch and querying effective ACLs afterward.
- Never run this script against the existing Development branch until a disposable-branch rehearsal and explicit approval are complete.
