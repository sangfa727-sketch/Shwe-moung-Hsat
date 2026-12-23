# Strict Migration Runner

Use only against a reviewed Neon Development disposable branch until a separate approval authorizes another target.

- `npm run migrations:check` validates source filenames and embedded history metadata.
- `npm run migrations:dry-run` lists pending migrations; with `DATABASE_URL`, it also checks Neon Auth prerequisite and database history without executing SQL.
- `npm run migrations:apply` requires `DATABASE_URL` and applies pending migrations one-by-one in transactions.

Safety behavior:
- Uses a PostgreSQL advisory lock to prevent concurrent runners.
- Requires Neon Managed Auth's `neon_auth.user` table.
- Supports a genuinely clean schema with no `public.schema_migrations` table yet (migration 0001 creates it).
- Rejects unknown versions, filename/history name drift, duplicate versions, and non-contiguous pending migrations.
- Each migration must record exactly its expected version/name before commit; failures roll back that migration.
- No credentials are stored in the repository. The connection string must be supplied securely by the operator.

Limitations:
- Existing `schema_migrations` stores no content checksum. This runner detects missing/unknown versions and name drift, but cannot prove that an already-applied SQL file's contents match the historical bytes.
- It does not provision roles/grants, apply the separate provisioning artifact, configure Auth, enable RLS, or deploy the Function.
- Migration 0003 is not intrinsically rerunnable; the runner skips it only when its exact history row already exists. A partial/manual schema change without the matching history row must fail preflight/rehearsal rather than be blindly retried.
- First-run migration 0001 requires the selected migration identity to have the required schema/extension permissions. Verify this on a disposable branch before use.
