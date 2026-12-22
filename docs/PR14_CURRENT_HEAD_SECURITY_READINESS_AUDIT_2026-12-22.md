# PR #14 Current-Head Security and Readiness Audit

**Audit date:** 2026-12-22  
**Branch:** `feat/neon-backend-foundation`  
**Reviewed source HEAD:** `f5a7d6f168fd7b33a4ee1fda93341bad12adc77f`  
**PR:** #14 — Open / Draft / Unmerged  
**Scope:** Read-only source review plus CI verification. This document adds no authorization, schema, or deployment behavior.

## 1. Exact-head verification

CI run #360 (run ID `51068039795`) completed with conclusion `success` for the reviewed HEAD. The run covered dependency audits, Neon Function dependency install/audit and Node 24 bundle, TypeScript, unit tests, and GitHub Pages production build.

This proves that the CI jobs passed for this source SHA. It does not prove live Neon Auth/OAuth behavior, deployed Function behavior, tenant isolation, operational workflows, or production readiness.

## 2. Current API surface

The reviewed Function exposes:
- `GET /health`
- `GET /v1/me`
- `PATCH /v1/me`
- `POST /v1/role-requests`

All other paths return 404. Operational shop, menu, order, rider, staff, admin-review, and financial APIs are not implemented. Keep them unavailable until authorization and RLS gates are complete.

The Function verifies a restricted runtime database identity before serving non-preflight requests. The check is cached after its first successful query; all connections in the configured pool use the same `DATABASE_URL` credential. This is a runtime misconfiguration guard, not user identity or tenant authorization.

## 3. Role model status

The frontend role contract names six logical roles and four shells:
- Customer → Customer App
- Shop Owner + Shop Staff → Shop App
- Rider → Rider App
- Admin + Super Admin → Internal Admin Control Panel

The persisted database constraint and API parser still support only `customer`, `shop_owner`, `rider`, and `admin`. Shop Staff and Super Admin are not persistable. The role-request API permits only Customer-only accounts to request Shop Owner or Rider; it does not grant those roles.

The current role request flow has no Admin approval/rejection endpoint and no atomic provisioning of the associated shop owner membership or canonical rider row. An `approved` request status alone must never be treated as active access.

Shop Staff must remain a per-shop membership with explicit per-shop permissions, not a global authorization grant. Admin and Super Admin must remain internal-only, independently provisioned roles.

## 4. Tenant and database security status

- Development application tables have no enabled RLS policies.
- The restricted runtime role intentionally lacks operational table access.
- The current schema has no shop-membership or per-membership permission persistence.
- `ensure_customer_role(uuid)` is SECURITY DEFINER and its current helper contract does not independently bind the argument to a database-verified authenticated subject. The API currently supplies the verified JWT subject, but this remains a database trust-boundary gap.
- The signed-context signer and RLS verifier design are not yet integrated into database authorization.

Therefore, do not add operational runtime grants or expose operational APIs. API-level checks and RLS must both be implemented and tested before operational data is accessible.

## 5. Frontend and app-shell status

The source contains shared UI components for Admin and Shop Owner workflows, but the four production app shells are not complete. In particular, a dedicated internal Admin route/shell and its authenticated approval workflow are absent. Existing demo/localStorage behavior is not a substitute for Neon-backed multi-user persistence.

The client role map and route checks are UX controls only. All protected actions must be independently authorized by the API and RLS.

## 6. Required implementation gates

1. Finalize role lifecycle and schema proposal for six roles, shop memberships, permission grants, audit events, and canonical rider linkage.
2. Define atomic Admin approval/provisioning for Shop Owner and Rider, plus internal-only Admin/Super Admin provisioning.
3. Resolve the database identity-context verifier and harden `ensure_customer_role` before relying on database-side identity.
4. Implement tenant-aware RLS and least-privilege grants only after explicit Development DDL approval.
5. Implement server-side authorization and adversarial tests for cross-user, cross-shop, nested-resource, role escalation, stale membership, and revocation cases.
6. Implement Neon-backed Customer, Shop, Rider, and Admin workflows; do not enable local demo persistence as production persistence.
7. Complete real Managed Auth/Google OAuth browser E2E and operational API/RLS E2E.
8. Re-run full diff/security audit and exact-HEAD CI before requesting merge approval.

## 7. Explicit non-actions

This audit does not authorize or perform DDL, grants/revokes, RLS changes, backfills, Auth configuration changes, live Function deployment, Production operations, or PR merge. PR #14 remains Draft / Open / Unmerged. No install packages should be produced until all four apps and their security/functional workflows are complete.
