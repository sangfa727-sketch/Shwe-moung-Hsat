# PostgreSQL RLS Integration Test Harness

**Status:** Implemented and CI-verified on PostgreSQL 17. This is a database-engine integration harness, not approval to enable application RLS or grant operational access.

## CI execution

- Workflow: `.github/workflows/ci.yml`
- PostgreSQL service: `postgres:17`
- Database: ephemeral `shwe_mong_hsat_test`
- Driver: locked `pg` dependency from `backend/neon-function`
- Test: `tests/postgres-rls.integration.mjs`
- Run: [CI #847](https://github.com/sangfa727-sketch/Shwe-moung-HSat/actions/runs/52675963982)
- Exact tested source SHA: `b2d6580bda7dbfff809745173c905ec343e8aa76`

The test creates its own schema and four NOLOGIN roles in the ephemeral CI database. It removes the schema, grants, and roles in a `finally` cleanup path. It does not connect to Neon Development or Production.

## Assertions covered

1. Table has both `relrowsecurity = true` and `relforcerowsecurity = true`.
2. Table owner is separate from the simulated tenant and runtime roles.
3. Runtime role has `BYPASSRLS = false`.
4. Tenant A can read only Tenant A rows; Tenant B can read only Tenant B rows.
5. Cross-tenant UPDATE and DELETE affect zero rows.
6. Cross-tenant INSERT is rejected by the RLS `WITH CHECK` predicate.
7. A common runtime role without a database-authenticated tenant identity sees no rows.
8. Setting a caller-controlled `app.user_id` GUC does not change the policy identity and does not grant access.
9. `row_security = off` does not bypass RLS; it raises insufficient-privilege when a policy would filter rows.
10. One physical PostgreSQL backend is reused across A → B → A without role leakage.
11. A rolled-back tenant write is not visible after rollback.
12. The real `inAuthenticatedTransaction` helper sets verified claims on the checked-out transaction client.
13. `request.jwt.claims` is transaction-local and does not leak after commit or rollback.
14. User A → User B context switching works on the same physical backend with a pool size of one.
15. Expired JWT claims and missing `exp` are rejected before a database callback runs.
16. Real EdDSA JWTs are signed in CI and verified by the production `createAuthenticator` code before reaching PostgreSQL.
17. Wrong signing key, wrong issuer, wrong audience, missing `exp`, and non-UUID subject are rejected.
18. Only the minimal verified claims (`sub`, `iss`, `aud`, `exp`) are propagated to the transaction-local database context.

## What this test does not prove

- It uses PostgreSQL role identity (`current_user`) as the test policy input. It does **not** implement or validate Neon `pg_session_jwt`, Managed Better Auth JWT claims, JWK startup configuration, signed database identity, or the production Function pool.
- It does not prove that a production policy may safely trust `request.jwt.claims`, `app.user_id`, or any other caller-settable GUC. Those remain untrusted unless a reviewed database verifier authenticates them. The context test verifies API-side propagation and pool hygiene only.
- It does not validate real customer/shop/rider/order tenant relationships, action-level authorization, child-row IDOR, financial custody, or business state transitions.
- It does not apply migrations or change any Neon branch.

## Required next gates

1. Keep operational runtime grants denied until a production-grade, independently verified database identity context is selected.
2. On an explicitly approved disposable Neon Development child branch, verify extension availability, JWK startup behavior, missing/wrong JWK denial, actual Managed Better Auth claim compatibility, expiry, `jti` replay/ordering, and physical backend reuse.
3. Add Neon-specific integration tests for signed identity and GUC fallback denial.
4. Add real tenant fixtures and adversarial API + RLS tests for customer, shop owner/staff, rider, order children, and settlements.
5. Only after those tests and schema/policy review, request separate approval for Development DDL/grants. Production remains a separate approval and rollout gate.
