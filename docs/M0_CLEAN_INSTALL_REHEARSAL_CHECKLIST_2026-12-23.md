# M0 Clean-Install Rehearsal — Execution Checklist

**Status:** Source artifacts prepared; migrations 0001–0003 were rehearsed on a disposable Development child branch. Migration 0004 and runtime provisioning have not been applied.
**Code target:** feat/neon-backend-foundation
**Database target:** Disposable child branch m0-clean-install-rehearsal-2026-12-23 only.
**Production:** Explicitly excluded.

## 1. Verified rehearsal evidence

- Neon project: steep-hill-42532956.
- Parent Development branch: br-cool-grass-bid0kcxw.
- Disposable child branch: br-floral-queen-bia1g46l.
- Database: shwe_mong_hsat, PostgreSQL 17.12.
- Fresh public schema was created on the child branch; Neon Auth schema/table was preserved.
- neon_auth."user" exists and contained zero users at rehearsal time.
- pgcrypto was installed in public.
- Migration 0001–0003 applied successfully in order.
- Post-apply verification found 18 public tables, history rows 1–3, the unique user_roles(user_id) constraint, and the expected SECURITY DEFINER helper definition.
- RLS remains disabled on the 18 public tables; no operational API is authorized.

## 2. Findings and remediation source artifacts

1. Migration 0003 left default PUBLIC EXECUTE on ensure_customer_role(uuid) in the clean rehearsal. Migration 0004 now revokes it.
2. Fresh schema had no profile privileges for smh_api_runtime; a separate profile-only provisioning artifact is prepared at db/provisioning/0001_profile_runtime_grants.sql.
3. The runtime artifact checks role existence, safe role attributes and absence of inherited memberships before granting access.
4. The current API source exposes only health and profile GET/PATCH. It has no role-request API. No role_requests access is granted.
5. The current migration source validator checks filename sequence/history metadata; it is not a database migration runner and does not prove live schema equivalence.

## 3. Remaining acceptance gates

- [ ] Review and run the migration source tests and CI.
- [ ] Review migration 0004 on the disposable branch before applying.
- [ ] Apply migrations 0001–0004 transactionally with a strict runner.
- [ ] Apply the separate provisioning artifact after explicit approval.
- [ ] Verify helper ACL has no PUBLIC EXECUTE and runtime EXECUTE only.
- [ ] Verify exact profile column privileges and denied operational/role_requests access.
- [ ] Run authenticated profile GET/PATCH using the actual restricted runtime credential.
- [ ] Run unauthenticated 401 and fail-closed rate-limit tests.
- [ ] Test role bootstrap with a pre-provisioned non-Customer role.
- [ ] Prove rerun/drift behavior against the live catalog.
- [ ] Complete M0 report with exact branch, commit, catalog timestamp and test evidence.

## 4. Change-control boundary

This checklist does not authorize SQL execution, migration, DDL, role changes, GRANT/REVOKE, RLS, Auth configuration, credential changes, Function deployment, Production operations, or PR merge. Obtain explicit approval for the exact target and operation.
