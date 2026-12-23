# Neon Development Runtime Role — Reproducible Provisioning Runbook

Status: operational runbook / preflight only. This document does not execute SQL and does not authorize DDL, grants, role changes, RLS changes, Production changes, or deployment.

## 1. Purpose and current gap

The application migrations `db/migrations/0001_core_schema.sql` and `db/migrations/0002_role_registration_requests.sql` create application tables and role-request structures. They do **not** provision the restricted API runtime role or its grants/helper function.

Development was manually configured with a restricted role named `smh_api_runtime`. The Neon Function must connect with that restricted role, not the highly privileged bootstrap/migration role `shwe_mong_hsat_app`.

A clean branch restored from committed migrations alone is therefore not yet guaranteed to be API-runnable. Treat runtime-role provisioning as a separate, controlled infrastructure prerequisite until it is made reproducible and verified.

## 2. Known verified Development state (2026-12-20)

The following were read-only verified against the Development branch:

- `smh_api_runtime` has `rolsuper=false`, `rolcreaterole=false`, `rolcreatedb=false`, `rolreplication=false`, and `rolbypassrls=false`.
- Runtime access is intentionally limited to:
  - `profiles`: SELECT plus column-level INSERT/UPDATE for the approved profile fields.
  - `role_requests`: SELECT plus column-level INSERT/UPDATE for the approved request fields.
  - `user_roles`: SELECT only.
  - `public.ensure_customer_role(uuid)`: EXECUTE granted to the runtime role; PUBLIC EXECUTE revoked.
- The helper is `SECURITY DEFINER`, owned by `shwe_mong_hsat_app`, with fixed `search_path = pg_catalog, public`.
- Runtime role has no SELECT/INSERT/UPDATE/DELETE on operational tables including shops, menus, orders, riders, settlements, wards, and related operational tables.
- Development application tables had no RLS policies at the time of verification.
- The original `shwe_mong_hsat_app` role has elevated capabilities including CREATEROLE, CREATEDB, REPLICATION and BYPASSRLS. It must not be used as the application runtime identity.
- Production `main` was not changed as part of this verification.

These facts are a dated snapshot, not a substitute for rechecking the live catalog before any provisioning or deployment.

## 2.1 Updated least-privilege findings (2026-12-23)

A later read-only Development ACL inventory supersedes the older summary above for the exact privilege shape. It confirms:

- `profiles`, `role_requests`, and `user_roles` have table-level SELECT for `smh_api_runtime`; this is broader than column-level SELECT and, with RLS currently disabled, permits row/column reads at the database privilege layer. Current API query predicates constrain the implemented profile/request routes, but this is not a substitute for RLS or least-privilege grants.
- `role_requests` has column-level UPDATE on `applicant_name`, `phone`, `requested_role`, `requested_at`, `shop_name`, and `vehicle_note`. The current API has no role-request edit endpoint, so these UPDATE privileges appear unnecessary and should be reviewed for reduction.
- Runtime column-level INSERT remains limited to the approved profile/request fields described in `M0_REPRODUCIBLE_BASELINE_AUDIT_2026-12-23.md`.
- Runtime has `USAGE` on `public` but no `CREATE`; it has no explicit access to the inspected application sequences. The application helper remains separately EXECUTE-granted to runtime, with no PUBLIC EXECUTE.
- `shwe_mong_hsat_app` has `USAGE` on `neon_auth` with grant option and SELECT/REFERENCES grant-option access on inspected Neon Auth tables. Keep this provisioning identity separate from Function runtime.
- PostgreSQL-default PUBLIC EXECUTE on inspected pgcrypto functions is distinct from the restricted application helper ACL.

**Action:** Update the intended provisioning artifact only after the exact required API column set is approved. Do not copy the current Development grants wholesale into a clean branch. No GRANT/REVOKE or role change was made during this audit.

## 3. Non-negotiable security invariants

1. The Function's `DATABASE_URL` must authenticate as `smh_api_runtime` (or a future equally restricted role), never the migration/bootstrap owner.
2. The runtime role must not be superuser, role creator, database creator, replication-capable, or RLS-bypass capable.
3. Do not grant schema-wide or table-wide privileges where column-level grants are required.
4. Do not grant runtime access to operational tables until their authorization model, RLS policies, and cross-tenant tests are approved and complete.
5. The customer-role helper must remain narrow, SECURITY DEFINER, fixed-search-path, and non-executable by PUBLIC.
6. The helper must validate/insert only the permitted base customer role; it must not become a generic role-grant function.
7. No secret, connection string, password, API key, or credential may be committed to Git.
8. Runtime grants must be checked using the actual runtime role, not inferred from the migration owner.
9. All setup and verification in this runbook is Development-only. Production requires a separate explicit approval and independent review.

## 4. Required provisioning artifact before calling setup reproducible

Do not copy SQL from memory or recreate grants from an incomplete description. First capture and review the authoritative Development definitions for:

- role attributes and membership/inheritance;
- schema USAGE;
- exact table-level and column-level privileges;
- helper function body, owner, SECURITY DEFINER flag, function configuration/search_path, and ACL;
- default privileges affecting future tables/functions;
- current migration versions and object ownership.

The reviewed artifact should be version-controlled as a dedicated, idempotent provisioning script or migration **only after** the exact SQL is derived from the live catalog and approved. It must contain no credentials. Prefer a separate infrastructure-provisioning step over embedding privileged role creation in ordinary application migrations.

## 5. Safe execution sequence (future, approval-gated)

### Preflight — read-only

- Confirm the target is Neon project `steep-hill-42532956`, Development branch `br-cool-grass-bid0kcxw`, database `shwe_mong_hsat`.
- Confirm the Production branch is not selected.
- Export/record current role attributes, grants, function definition/ACL, object owners, and migration versions.
- Confirm the existing API connection identity and do not display credentials.
- Compare current catalog state with the reviewed provisioning artifact.
- Stop on unexpected role ownership, grants, policies, or object drift.

### Apply — requires fresh explicit approval

- Apply only the reviewed Development provisioning artifact.
- Do not use a broad owner credential as the Function's runtime secret.
- Do not add operational table privileges, RLS policies, new application schema, or data backfill as part of this setup unless separately approved.
- Record exact branch, script hash, operator, timestamp, and outcome.

### Verify — read-only after apply

Run checks as both the restricted runtime role and an administrative read-only auditor:

- role attributes are all least-privilege;
- expected profile/request column privileges are present;
- `user_roles` is read-only;
- all operational table privileges remain denied;
- helper owner, SECURITY DEFINER, fixed search_path, and ACL are correct;
- PUBLIC cannot execute the helper;
- no unexpected default privileges or grants exist;
- the Function health endpoint connects using the restricted identity;
- unauthenticated protected API requests still return 401.

A verification report must identify the branch and catalog timestamp. Do not include secrets.

## 6. Clean-branch reproducibility test

Before describing setup as reproducible, use a disposable Development/test branch or equivalent isolated clone:

1. Apply only committed application migrations in order.
2. Apply the separately reviewed provisioning artifact using its intended privileged setup identity.
3. Configure the Function with a secret reference to the restricted runtime connection string.
4. Verify the role/grant invariants above.
5. Run authenticated API tests with a safe test account.
6. Confirm the runtime cannot read operational tables or mutate user_roles directly.
7. Confirm the helper can bootstrap only the customer role.
8. Confirm no test or setup step touches Production.

Do not use Production as a test target.

## 7. Current limitations / blockers

- The exact live SQL definition for all manual grants/helper provisioning has not yet been committed as a reviewed, reproducible artifact.
- The real Neon Auth user-token E2E sequence is still pending.
- The application schema currently has no tenant-aware RLS policies.
- The current Function endpoints are limited to `GET /health`, `GET /v1/me`, and `PATCH /v1/me`. There is no role-request API route in the audited source; operational order/address APIs must remain unavailable until authorization/RLS are ready.
- No automated migration currently provisions `smh_api_runtime` from a clean branch.

## 8. Approval boundary

This runbook is documentation only. It does not authorize:

- CREATE/ALTER/DROP ROLE or FUNCTION;
- GRANT/REVOKE;
- any schema migration or DDL;
- RLS enablement or policy changes;
- changing the Function's database credential;
- Production branch access or mutation;
- PR merge.

Obtain explicit approval for the concrete Development SQL/artifact and its exact target before execution.
