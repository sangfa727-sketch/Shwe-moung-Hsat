# Development RLS Source Readiness Audit

**Date:** 2026-12-22  
**Scope:** Read-only source and Development-clone inspection for PR #14.  
**Repository ref inspected:** `feat/neon-backend-foundation` at `6c27407b10c3ad327f29ac353599f7edbfea10cc`.  
**Development source branch:** `br-cool-grass-bid0kcxw`.  
**Disposable child branch:** `br-wandering-glade-bix50r2c` (`dev-restore-rehearsal-2026-12-22`).  
**Production:** `main` / `br-icy-hat-bipluov4`; not accessed or modified.

## 1. Executive result

**RLS rollout is not implementation-ready.** The current fail-closed boundary is correct: `smh_api_runtime` has no operational-table access, is not a table owner, and has `BYPASSRLS = false`. Development application RLS is not enabled. Do not grant operational access or enable operational endpoints until the transaction identity, authorization, policy, and negative-test gates below are complete.

This audit changed no database objects, grants, RLS settings, application data, runtime configuration, deployment, or Production resources. The only repository change associated with this audit is this documentation file.

## 2. Source findings

### 2.1 Authenticated database calls are not yet uniformly transaction-scoped

In `backend/neon-function/index.mjs`:

- `PATCH /v1/me` calls `pool.query(UPDATE profiles ...)` directly, outside `inTransaction`.
- `GET /v1/me` creates/updates the profile and calls `ensure_customer_role` inside one transaction, but then reads `user_roles` and `role_requests` using two independent `pool.query` calls.
- `POST /v1/role-requests` uses `inTransaction`, but does not establish a verified transaction-local RLS identity context.

The current SQL parameterization and subject binding in these routes are useful application safeguards. They are not a substitute for the future RLS context contract. Before enabling RLS on these tables, all protected statements must run through a consistent transaction boundary that establishes and verifies identity context on the same checked-out connection.

### 2.2 Signed transaction identity is design-only

The RLS design documents reject a raw `app.user_id` custom setting as an identity proof and propose a short-lived signed context envelope. Source inspection found no implementation of:

- a server-side context signer and dedicated signing-key configuration;
- transaction-local envelope propagation;
- a database-side signature/expiry/audience verifier;
- a verified-subject helper consumed by RLS policies;
- key rotation, malformed-context, expiry, and connection-pool reuse tests.

Do not substitute a raw subject GUC or JWT role claim. Do not enable policies that trust an unverified custom setting. The signed-envelope design itself still needs a concrete, reviewed implementation and threat-model test suite before DDL is approved.

### 2.3 SECURITY DEFINER customer-role helper is not subject-bound at the database boundary

Read-only inspection of the Development clone found:

- Function: `public.ensure_customer_role(uuid)`
- Owner: `shwe_mong_hsat_app`
- `SECURITY DEFINER = true`
- Fixed `search_path = pg_catalog, public`
- `EXECUTE` granted to `smh_api_runtime`; not granted to PUBLIC.
- Body inserts only the `customer` role for the supplied UUID.
- Runtime role has no direct INSERT/UPDATE privilege on `user_roles`.

The API currently passes the verified token subject to this helper. However, the function itself does not verify that its argument equals the authenticated caller. A holder of the runtime DB credential can invoke it with another UUID. This does not grant Shop Owner, Rider, Admin, or Super Admin privileges, but it permits Customer-role rows to be created for arbitrary existing profile IDs and weakens identity integrity.

**Required design correction before wider use:** bind the helper to a database-verified transaction identity and remove the caller-selected UUID argument (or replace it with an equally strong subject-bound mechanism). Keep the helper narrowly scoped, audit its owner/ACL, and add a negative test proving one user's context cannot provision a role for another user.

### 2.4 Migration reproducibility is incomplete

The committed migrations currently contain:

- `0001_core_schema.sql`: application tables, constraints, indexes, extension declaration, and migration ledger entry.
- `0002_role_registration_requests.sql`: role request table/indexes and migration ledger entry.

They do not provision the `smh_api_runtime` role, the `shwe_mong_hsat_app` ownership model, the customer-role SECURITY DEFINER helper, or the narrow runtime table/column/function grants observed in Development. Those objects are currently part of the manually provisioned Development environment, not a fully reproducible clean-branch migration sequence.

Before a clean-branch migration rehearsal can be called reproducible, document and test the required Neon Managed Auth prerequisite, role/owner bootstrap, helper creation, ACLs, default privileges, and post-migration catalog assertions. Never put privileged owner credentials into the Function runtime.

## 3. Development-clone evidence

The disposable child branch became `ready` and its database inspection confirmed:

- Database: `shwe_mong_hsat`
- Public application base tables: 18
- Neon Auth base tables: 9
- Migration ledger: versions 1 and 2
- `ensure_customer_role(uuid)` definition and ACL as described above
- `smh_api_runtime`: not superuser, no CREATEDB/CREATEROLE, `BYPASSRLS = false`
- `shwe_mong_hsat_app`: owns the helper and is privileged (`BYPASSRLS = true`, CREATEDB/CREATEROLE); keep it out of Function runtime.

The clone was created from Development because Neon rejected manual snapshot creation on the non-root Development branch. **This is a Development child-branch clone, not a snapshot restore or a completed PITR restore rehearsal.** No write or DDL was performed on the clone.

## 4. Required implementation sequence

1. Define and independently review the signed-context verifier, key custody, rotation, expiry, audience, and SQL-injection threat model.
2. Refactor every authenticated database unit of work to a single transaction and set the verified context on that exact connection.
3. Replace or harden `ensure_customer_role(uuid)` so it cannot provision a role for a caller-selected identity.
4. Make the Neon Managed Auth prerequisite, role bootstrap, ownership, helper, grants, and ACLs reproducible from reviewed migrations/bootstrap scripts.
5. Finalize shop membership, staff permission, rider binding, and platform-admin provisioning contracts.
6. Resolve order-rider-note assignment integrity, status-event append-only/actor integrity, and settlement polymorphic-FK integrity.
7. On a disposable Development branch, apply RLS/GRANT changes only after separate explicit approval; inspect policies, owners, FORCE RLS, ACLs, and runtime access.
8. Run positive and adversarial tests: no context, forged/raw GUC, invalid/expired signature, user A→B pool reuse, cross-user, cross-shop, staff permission denial, revoked membership, customer order ownership, rider assignment, child-row IDOR, joins/counts/exports/RETURNING, and privilege-boundary probes.
9. Keep operational endpoints disabled until API authorization and database RLS tests both pass. Require real Neon Auth integration and browser E2E before release.

## 5. Explicit non-actions and approval gates

- No DDL, grants, role changes, RLS policies, FORCE RLS, backfills, or operational API access were changed.
- No Production branch, Auth configuration, Function deployment, or PR merge was changed.
- This document does not authorize a Development schema/privilege mutation.
- A future Development DDL/RLS implementation requires a separate explicit approval.
- PR #14 remains Draft / Open / Unmerged until the complete diff/security audit, exact-head CI, integration tests, and explicit merge approval are satisfied.


## 6. Follow-up source change — transaction boundary refactor

**Commit:** `c8134992109cd5bee97c7034c298f738f0b90327`  
**Scope:** Source-only change to `backend/neon-function/index.mjs`.

The authenticated profile routes now use these transaction boundaries:

- `PATCH /v1/me`: profile UPDATE executes through `inTransaction` on a checked-out client.
- `GET /v1/me`: profile bootstrap, customer-role helper call, roles read, and latest role-request read now execute sequentially through the same transaction client. The response is assembled from that transaction's results.

This removes the previously identified split-connection behavior for these two routes and gives a single consistent database unit of work. Existing `inTransaction` unit tests cover successful commit, rollback on failure, preservation of the original error, and client release.

**Remaining limitations:** this change does not establish a verified transaction-local identity context, does not harden `ensure_customer_role(uuid)`, and does not enable RLS. `POST /v1/role-requests` remains transactional but still lacks the future signed identity context. No database, grant, Auth, deployment, or Production changes were made. Full CI for the new commit must pass before treating this source change as verified.


## 7. Signed-context source prototype follow-up (2026-12-22)

Commits `d832888`, `5608320`, and `f693020` add a Function-side signer prototype and transaction-local transport helper, with focused Vitest coverage.

- The signer uses Node built-in HMAC-SHA-256, a base64url key with at least 256 bits, constrained key ID, explicit audience, fixed-order versioned payload, UUID subject/nonce, and a maximum 60-second lifetime.
- The transport helper sets only `app.signed_context` with parameterized `pg_catalog.set_config(..., true)` on the same transaction client used by its callback.
- Tests cover deterministic MAC bytes, invalid configuration/claims, same-client sequencing, rollback/release on context setup failure, and envelope size rejection.

**This does not close the RLS identity blocker.** No database verifier, protected key store, verifier ACL, RLS policy, key rotation implementation, nonce replay store, or PostgreSQL integration test exists. The helper is not wired into API routes and must not be treated as an authorization boundary. A raw custom GUC remains forgeable by a SQL-capable role. Do not configure secrets or enable RLS based on this prototype alone.

The next safe implementation work is to specify and independently test the PostgreSQL verifier contract (including exact byte parsing and HMAC comparison), then prepare—but not apply—the Development migration and key-provisioning plan for explicit approval.
