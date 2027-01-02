# RLS + JWT Tenant-Isolation POC

**Status:** Isolated PostgreSQL 17 proof-of-concept only. This is not a production migration or authorization implementation.

## Scope and safety

- Runs only against an ephemeral GitHub Actions PostgreSQL 17 service database.
- No Neon branch, Neon Data API, live database, credentials, Function, Storage, or Production resources are accessed or changed.
- Creates and drops only its own roles, table, and function in the disposable database.
- Does not enable Neon Data API or install extensions.

## What it proves

1. With tenant context supplied by a trusted gateway, RLS scopes reads to one tenant.
2. Cross-tenant UPDATE and DELETE affect zero rows; cross-tenant INSERT is rejected.
3. Updating an owned row to another tenant ID is rejected by the RLS `WITH CHECK` policy.
4. Missing context returns zero rows; malformed UUID context errors closed.
5. Runtime is neither SUPERUSER nor BYPASSRLS, has no membership in the table-owner role, and cannot execute the owner-only SECURITY DEFINER probe.
6. Test writes are rolled back.

## Critical negative control: GUC is not JWT verification

The POC deliberately changes request.jwt.claim.tenant_id from the runtime role itself and demonstrates that the role can then read the other tenant's row. This is an expected negative-control result, not a passing security property.

PostgreSQL custom GUC values are mutable by a SQL-capable role. RLS policies that trust such values are safe only when the database role cannot execute arbitrary SQL or the context is established by a trusted ingress that validates the JWT and controls the role/session boundary. A successful RLS test does not prove JWT signature, issuer, audience, expiry, or jti validation.

This POC does not implement JWT cryptographic verification. Invalid/expired JWT rejection must be tested at the actual trusted ingress. For the current architecture, this means validating the Function verifier and proving that only its verified actor context can be consumed by protected SQL routines; SQL-capable credential compromise remains a separate threat model.

## Required follow-up before architecture approval

- Preserve the current Neon Function + direct `pg` architecture unless a separately approved architecture migration is justified.
- Prove a database-verifiable, transaction-bound actor context established only after the Function verifies the external JWT; do not trust caller-writable custom GUCs as identity proof.
- Validate signature, issuer, audience, purpose, expiry, subject, replay prevention, transaction binding, rollback/concurrency, and key custody in isolated tests before considering implementation.
- Treat Neon Data API as an optional PostgREST/database-access migration only, not as the selected next step for the current direct-SQL backend.
- Keep App Owner/Admin privileged operations outside customer-facing RLS grants and behind the separately reviewed command boundary.
- Test tenant membership mapping for customer, shop owner, and rider identities; do not assume a user UUID is itself a tenant UUID.
- Test SECURITY DEFINER ownership, fixed search_path, execute grants, FORCE ROW LEVEL SECURITY, role memberships, and every table policy.
- Do not apply any RLS migration, enable Data API, or deploy to Neon until a separate design review and explicit user approval.

## Expected result

The workflow must pass the positive tenant-isolation and least-privilege checks and also reproduce the mutable-GUC impersonation negative control. The negative control passing means the trust gap is demonstrably present; it must not be reported as end-to-end JWT security.


## CI note
Fixture rows are seeded by the disposable database superuser because `FORCE ROW LEVEL SECURITY` also subjects the table owner to row policies. Runtime-role assertions are performed separately after seeding.
