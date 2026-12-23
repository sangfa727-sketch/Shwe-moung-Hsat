# M0 Clean-Install Rehearsal — Execution Checklist

**Status:** Prepared checklist; no branch creation, SQL, grants, Auth changes, Function deployment, or Production access performed.
**Code target:** `feat/neon-backend-foundation`
**Database target for a future rehearsal:** disposable child branch of Neon Development only.
**Production:** Explicitly excluded.

## 1. Release decision

A clean install is **not yet reproducible** from the committed application migrations alone. Do not label M0 complete and do not proceed to Production bootstrap.

The minimum source set currently consists of:

1. `db/migrations/0001_core_schema.sql`
2. `db/migrations/0002_role_registration_requests.sql`
3. `db/migrations/0003_single_role_per_account.sql` (Development has already applied version 3; a fresh branch needs the complete ordered migration chain)

These SQL files do not provision the restricted Function runtime role, its exact grants, or the `public.ensure_customer_role(uuid)` helper. Migration 0001 also depends on Neon Managed Auth's `neon_auth."user"` relation and pgcrypto availability/privileges.

## 2. Preconditions before a disposable rehearsal

- [ ] Confirm Neon project `steep-hill-42532956`.
- [ ] Confirm source branch is Development `br-cool-grass-bid0kcxw`.
- [ ] Create/use a disposable child branch only after explicit approval for branch creation.
- [ ] Confirm the child branch has the required Neon Managed Auth schema and user relation; record the supported way it is provisioned.
- [ ] Confirm pgcrypto availability, owner, schema, and migration-actor privileges.
- [ ] Capture the exact migration actor and ensure it is not the Function runtime identity.
- [ ] Capture exact live role attributes, role membership/inheritance, schema ACLs, table/column ACLs, sequence ACLs, function definitions/ACLs, object ownership, and default privileges.
- [ ] Do not copy the privileged `shwe_mong_hsat_app` credential into Function configuration.

## 3. Migration runner requirements

Before running migrations on a clean branch, the runner must:

1. Apply migrations in ascending version order.
2. Compare every existing `schema_migrations.version` row with the exact expected migration name; stop on a mismatch.
3. Execute each migration transactionally where supported.
4. Insert the migration-history row only after all statements for that migration succeed.
5. Fail closed on object-definition drift. `IF NOT EXISTS` and `ON CONFLICT DO NOTHING` are not schema-equivalence checks.
6. Reject duplicate role rows before enforcing the unique `user_roles(user_id)` invariant.
7. Verify the expected constraint and helper definition after execution, not only the history row.
8. Never silently skip an unknown or out-of-order migration.

**Known migration concern:** Migration 0003 adds `user_roles_one_role_per_user` without checking whether an equivalent constraint already exists. It is not safely rerunnable as written. Do not edit an already-applied migration in place; if hardening is required, prepare a separately reviewed forward migration or runner guard.

## 4. Runtime provisioning is a separate privileged stage

Do not create a speculative SQL provisioning script from the prose ACL summary. The authoritative script can only be generated after exact live definitions and grants have been captured and reconciled.

The reviewed artifact must specify:

- Exact restricted role attributes and LOGIN status.
- Explicit role memberships (prefer none unless proven necessary).
- `public` schema USAGE only as required; no CREATE.
- Narrow column-level privileges matching the current Function SQL.
- No runtime privileges on operational tables, sequences, or unrelated schemas.
- Exact `ensure_customer_role(uuid)` definition, owner, SECURITY DEFINER, fixed search_path, and ACL.
- No PUBLIC EXECUTE on the application helper.
- No secrets or connection strings in Git.

Current least-privilege review identified excess table-level SELECT on `profiles`, `role_requests`, and `user_roles`, plus `role_requests` UPDATE grants not used by current routes. The currently inspected Function source has no role-request endpoint, so the live Development role-request grants are legacy/excess relative to this source snapshot. Treat the proposed revocation/narrowing as a review delta only; it has not been approved or applied.

## 5. Identity and role-policy gates

- Public signup is Customer-only.
- Shop Owner candidate is recruited externally, receives Shop App access from Admin, signs up with their own email, and receives no Shop permission until Admin approves the exact authenticated account UUID.
- Shop Owner approval must atomically replace the previous role with the exclusive Shop Owner role and bind the approved Shop.
- Rider is Admin-provisioned only; no public Rider application.
- Shop Staff are hired externally and, if later enabled, receive shop-scoped membership through a controlled process; no public Staff signup.
- Admin and Super Admin are internal provisioning only.
- No account may hold two active application roles. Customer must not remain assigned alongside Shop Owner, Rider, Admin, or another exclusive role.

The current Function source has no Admin provisioning endpoint and no Shop Owner candidate approval workflow. Do not infer completion from the frontend app shell.

## 6. Signed context / RLS gate

The Node HMAC signed-context helper is an isolated prototype. There is no committed PostgreSQL verifier/key-custody implementation or RLS policy set that makes its GUC trustworthy. A SQL-capable runtime can set a custom GUC unless PostgreSQL independently validates the MAC and claims.

Therefore:

- Do not wire the signer into protected routes.
- Do not configure a signing secret.
- Do not treat `app.signed_context` as authenticated identity.
- Do not enable RLS based on the prototype.
- Resolve database-side cryptographic verification, key custody, replay semantics, and cross-runtime known-answer tests first.
- Test connection-pool A→B reuse and negative cross-user/cross-shop access before enabling operational APIs.

## 7. Disposable rehearsal acceptance

A future rehearsal may be called successful only when all of the following are evidenced on the disposable Development child branch:

- [ ] Neon Auth prerequisite is present and verified.
- [ ] All migrations apply in order on an empty application schema.
- [ ] Re-running the migration runner safely verifies exact state without silently accepting drift.
- [ ] Migration history exactly matches expected versions and names.
- [ ] Role constraint and helper definition match reviewed expectations.
- [ ] Runtime role is least-privileged and cannot access operational tables/sequences.
- [ ] Profile GET/PATCH work using the restricted runtime identity. The currently inspected `backend/neon-function/index.mjs` exposes no `/v1/role-requests` route; do not include role-request API tests unless a later audited commit restores that route.
- [ ] Unauthenticated protected requests return 401.
- [ ] Role bootstrap cannot add Customer to a pre-provisioned non-Customer account.
- [ ] No multi-role account can be persisted.
- [ ] Function health and authenticated API smoke tests pass against that child branch.
- [ ] No Production resource was selected or modified.

## 8. Change-control boundary

This checklist authorizes no Neon branch creation, SQL execution, migration, DDL, role creation/alteration, GRANT/REVOKE, RLS, Auth configuration, secret change, Function deployment, Production operation, or PR merge. Obtain explicit approval for the exact target and change set before any such operation.
