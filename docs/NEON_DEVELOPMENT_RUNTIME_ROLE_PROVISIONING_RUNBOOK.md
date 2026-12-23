# Neon Development Runtime Role — Reproducible Provisioning Runbook

Status: reviewed source artifacts and preflight only. No SQL, grants, role changes, RLS changes, Production changes, or deployment are authorized by this document.

## 1. Current source scope

The audited Function source currently exposes only:
- GET /health
- GET /v1/me
- PATCH /v1/me

There is no /v1/role-requests endpoint in the current source. Do not grant role_requests access or test role-request APIs unless a later audited source commit adds that route.

The Function must connect as smh_api_runtime, never as the elevated migration/bootstrap role shwe_mong_hsat_app.

## 2. Application migrations

The current ordered application migration chain is:
1. db/migrations/0001_core_schema.sql
2. db/migrations/0002_role_registration_requests.sql (legacy table only; no current API route)
3. db/migrations/0003_single_role_per_account.sql
4. db/migrations/0004_restrict_customer_role_helper.sql

Migration 0004 revokes PostgreSQL-default PUBLIC EXECUTE on public.ensure_customer_role(uuid). It does not grant runtime access. Restricted runtime grants are kept in a separate privileged provisioning artifact.

## 3. Reviewed provisioning artifact

File: db/provisioning/0001_profile_runtime_grants.sql

The artifact:
- Requires a pre-existing smh_api_runtime login role.
- Fails closed if the role is absent, has elevated attributes, or inherits another role.
- Grants schema USAGE only.
- Grants profile column SELECT/INSERT/UPDATE needed by current GET/PATCH queries.
- Grants user_roles(user_id, role) SELECT and helper EXECUTE.
- Revokes role_requests and all operational table privileges, plus sequence privileges.
- Contains no credentials and does not create/change a password.

The artifact does not create the login role or configure its secret. Those are separate Neon credential-management operations and require independent review.

## 4. Required verification

On a disposable Development child branch only:
- Apply migrations 0001–0004 transactionally through the reviewed runner.
- Apply the separate provisioning artifact using a privileged migration identity, only after explicit approval.
- Verify role attributes, no inherited memberships, schema USAGE/no CREATE, exact column ACLs, no role_requests/operational table access, no sequence access, and no PUBLIC helper EXECUTE.
- Connect using the actual runtime credential and execute profile GET/PATCH queries.
- Verify ensure_customer_role cannot add Customer to an account that already has another role.
- Verify unauthenticated protected routes return 401 and missing rate-limit configuration fails closed.
- Verify no direct runtime mutation of user_roles and no access to operational tables.

## 5. Important remaining security limitation

The helper accepts a caller-supplied UUID. The current Node API passes the verified JWT subject, but the database helper itself does not cryptographically bind that UUID to the authenticated request. Keep its EXECUTE privilege limited to the trusted Function runtime; do not treat it as a generic role-management interface.

RLS is not yet enabled on the application tables. Do not expose operational APIs or grant operational privileges until database-verifiable actor context, tenant-scoped RLS policies, and adversarial cross-user/cross-shop tests are complete.

## 6. Approval boundary

This runbook and SQL artifact do not authorize:
- running migration 0004 or the provisioning script;
- CREATE/ALTER/DROP ROLE or FUNCTION;
- GRANT/REVOKE on any live branch;
- RLS or policy changes;
- changing Function credentials or Auth configuration;
- deploying the Function;
- Production access or changes;
- PR merge.

Obtain explicit approval for the exact Development target and SQL set before execution.
