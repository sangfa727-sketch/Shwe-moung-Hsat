# M0 Migration Reproducibility and Signed-Context Source Audit — 2026-12-23

**Status:** Read-only Development catalog + GitHub source audit. No migrations, DDL, roles, grants, secrets, Auth, RLS, Function configuration, or deployments were changed.
**Development target:** Neon project `steep-hill-42532956`, branch `br-cool-grass-bid0kcxw`, database `shwe_mong_hsat`.
**Source baseline:** PR #14 head at audit start `a34d3d6102cc89e4d37ae5913bb571e89fd944ed`.
**Production:** Not accessed.

## 1. Live migration and object baseline

Read-only catalog results:

- `public.schema_migrations` contains exactly:
  - version 1 — `core_schema`
  - version 2 — `role_registration_requests`
- `pgcrypto` version 1.3 is installed in schema `public`, owned by `shwe_mong_hsat_app`.
- `pg_session_jwt` is not installed (no extension row returned).
- Sampled application relations `schema_migrations`, `profiles`, `user_roles`, `role_requests`, `orders`, and `shops` are owned by `shwe_mong_hsat_app`.
- `public.ensure_customer_role(uuid)` is owned by `shwe_mong_hsat_app`, SECURITY DEFINER, with fixed `search_path=pg_catalog, public`.

## 2. Migration source reproducibility findings

Source review of `db/migrations/0001_core_schema.sql` and `0002_role_registration_requests.sql` confirms:

1. Migration 0001 references `neon_auth."user"(id)` when creating `public.profiles`. The Neon Managed Auth schema/relation must already exist, with suitable privileges for the migration actor. The application migration is not a standalone bootstrap for Neon Auth.
2. Migration 0001 runs `CREATE EXTENSION IF NOT EXISTS pgcrypto`. A clean target therefore needs a migration identity permitted to create/use the extension (or an explicitly verified preinstalled extension). The existing Development extension state alone does not prove a fresh branch can create it.
3. Both migrations use `CREATE TABLE/INDEX IF NOT EXISTS` and record versions with `ON CONFLICT (version) DO NOTHING`. This supports repeat invocation for matching schema state, but it does not validate that an existing object has the expected definition or that an existing version row has the expected migration name.
4. The two committed migrations do not create `smh_api_runtime`, reproduce its exact grants/membership, or create `ensure_customer_role(uuid)`. The separate runtime provisioning runbook correctly records that gap but does not yet provide an authoritative executable provisioning artifact.
5. Therefore, current migrations plus the current runbook do **not** yet demonstrate a clean, reproducible Function-ready Development environment.

### Required future migration-runner controls

- Check each applied version against both the expected version and exact migration name.
- Fail on object-definition drift rather than relying only on `IF NOT EXISTS`.
- Run each migration in a transaction where supported; record a version only after all required statements succeed.
- Make Neon Managed Auth prerequisite, extension availability/privileges, migration owner, and runtime provisioning explicit.
- Keep privileged provisioning separate from ordinary app runtime credentials; do not commit secrets.
- Prove from a disposable Development child branch before claiming reproducibility.

No migration was executed or replayed during this audit.

## 3. Signed-context source review

Files inspected: `backend/neon-function/signed-context.mjs`, `backend/neon-function/http-utils.mjs`, `docs/SIGNED_CONTEXT_SQL_VERIFIER_CONTRACT.md`, and `docs/RLS_CONTEXT_INTEGRITY_DESIGN.md`.

### What the source prototype does correctly

- Uses Node built-in HMAC-SHA-256; no new dependency.
- Requires a base64url secret decoding to at least 256 bits, canonical round-trip encoding, constrained key ID and audience.
- Limits TTL to 1–60 seconds (default 45 seconds).
- Validates UUID subject and nonce, normalizes them to lowercase, and checks safe integer clock/expiry values.
- MACs the exact version/key-ID/payload string.
- Limits the envelope to 2,048 characters.
- Sets `app.signed_context` with parameterized `set_config(..., true)` inside a transaction.
- `inTransaction` checks out one client, begins, runs the callback on that same client, commits or rolls back, and releases in `finally`.

### Authorization blockers — do not integrate yet

1. The source comment explicitly says the helper must not authorize data until a database-side verifier and RLS policies are installed and independently tested.
2. No verifier function, protected key store, key provisioning, or RLS policies are present in the committed migrations.
3. A custom GUC is user-settable by a SQL-capable role; the envelope is not trusted until PostgreSQL independently validates its MAC and claims.
4. Nonce is not consumed or tracked. The design explicitly treats it as correlation metadata; replay prevention is not implemented.
5. The verifier contract documents a PostgreSQL HMAC comparison timing limitation. No vetted constant-time database comparison primitive has been approved or demonstrated in the target environment.
6. The signer is not integrated into the authenticated API route transaction paths. Current routes must not be described as using signed-context authorization.
7. The existing `ensure_customer_role(uuid)` accepts a caller-supplied UUID. The API currently passes the verified subject, but the SQL helper itself does not derive the actor from independently verified database context.

### Safe decision

Keep the signed-context code as an isolated, tested source prototype only. Do not set signing-key secrets, wire it into API routes, trust the GUC, create a verifier/key table, or enable RLS on its basis. First resolve the database-verifier cryptographic comparison and key-custody design; then implement known-answer cross-runtime tests, tampering/expiry/audience tests, replay decision, same-client transaction tests, pool A→B reuse tests, and two-user RLS adversarial tests.

### 3.1 Follow-up source verification against the current PR branch

A follow-up read-only fetch of `backend/neon-function/index.mjs`, `http-utils.mjs`, `signed-context.mjs`, and `signed-context.test.mjs` confirms:

- `index.mjs` imports `inTransaction` and the existing authentication/rate-limit helpers, but does not import `createContextSigner` or `inSignedContextTransaction`.
- The current authenticated `/v1/me` and `/v1/role-requests` routes continue to bind SQL predicates/parameters to `user.id` from the verified Better Auth JWT. They do not use `app.signed_context`.
- The Function's current PostgreSQL pool is created from `process.env.DATABASE_URL`; no signed-context key or signer configuration is read by this source.
- Existing signed-context unit tests validate deterministic Node-side envelope construction, input/configuration rejection, transaction-local GUC setup on the same checked-out client, rollback/release on setup failure, and oversized-envelope rejection.
- There is no PostgreSQL verifier implementation or verifier integration test in the inspected source. The tests do not establish that PostgreSQL can authenticate the envelope, prevent replay, or enforce cross-user RLS.

This confirms the prototype is isolated from live route authorization. It is not a defect in the currently implemented `/v1/me` route by itself; it is a hard blocker to enabling future RLS-protected operational routes using this proposed mechanism.

## 4. Next actions

1. Finish the read-only ACL inventory and reconcile it with the least-privilege grant proposal.
2. Decide a safe, independently verifiable database identity mechanism before operational API work.
3. Prepare a clean-branch migration rehearsal plan; child-branch creation and any SQL execution require separate explicit approval.
4. Keep PR #14 Draft/Open/Unmerged. Do not deploy Neon Function, change Auth, mutate DB, or touch Production as part of this audit.

