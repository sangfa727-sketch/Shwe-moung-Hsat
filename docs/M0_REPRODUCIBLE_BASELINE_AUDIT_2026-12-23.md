# M0 Reproducible Baseline — Read-only Audit (2026-12-23)

**Status:** Audit only. No SQL, role, grant, migration, Function, Auth, or deployment changes were made.
**Target:** Neon Development project `steep-hill-42532956`, branch `br-cool-grass-bid0kcxw`, database `shwe_mong_hsat`.
**Production:** Not accessed or modified by this audit.
**Related:** `NEON_DEVELOPMENT_RUNTIME_ROLE_PROVISIONING_RUNBOOK.md`, `NEON_API_CUTOVER_READINESS_AUDIT.md`.

## 1. Migration baseline

Live `public.schema_migrations` contains exactly:

| Version | Name |
|---:|---|
| 1 | `core_schema` |
| 2 | `role_registration_requests` |

The committed migrations create the application schema and role-request table. They do not create the restricted runtime role, its grants, or `public.ensure_customer_role(uuid)`.

**Finding M0-01 — clean-branch bootstrap is incomplete.** Applying the two committed migrations alone does not reproduce the current Function runtime prerequisites. A separate, reviewed, privileged provisioning artifact and a disposable clean-branch test are still required.

## 2. Runtime role attributes

Read-only catalog query returned:

| Role | Superuser | Create role | Create DB | Replication | BYPASSRLS |
|---|---:|---:|---:|---:|---:|
| `smh_api_runtime` | false | false | false | false | false |
| `shwe_mong_hsat_app` | false | true | true | true | true |

The Function must continue using the restricted runtime identity. The application/bootstrap owner is privileged and must never be used as the Function runtime credential.

## 3. Current helper definition

Live catalog confirms:

- Signature: `public.ensure_customer_role(uuid)`
- Owner: `shwe_mong_hsat_app`
- `SECURITY DEFINER`: true
- Fixed function configuration: `search_path=pg_catalog, public`
- EXECUTE: granted to `shwe_mong_hsat_app` and `smh_api_runtime`; no PUBLIC grant appears in the function ACL.
- Body inserts only `(p_user_id, 'customer')` into `public.user_roles` with `ON CONFLICT DO NOTHING`.

The helper is narrow in its current body. Before treating it as reproducible, the setup artifact must capture its exact body, owner, ACL, function configuration, and the required role/profile constraints. Also verify the helper cannot be abused with a UUID other than the authenticated subject; current Function call sites pass the verified subject, but the database function itself does not bind the argument to a cryptographically verified actor.

## 4. Runtime grants — least-privilege review

The current Development catalog shows the runtime role has access only to:

- `profiles`: table-level SELECT; column-level INSERT on `user_id, display_name, phone`; column-level UPDATE on `display_name, phone, updated_at`.
- `role_requests`: table-level SELECT; column-level INSERT on `user_id, requested_role, applicant_name, phone, shop_name, vehicle_note`; column-level UPDATE on `applicant_name, phone, requested_role, requested_at, shop_name, vehicle_note`.
- `user_roles`: table-level SELECT.
- `public.ensure_customer_role(uuid)`: EXECUTE.

No runtime CRUD privileges were returned for operational tables such as shops, menu items, orders, riders, customer addresses/favourites, order children, or settlements.

**Finding M0-02 — role-request UPDATE grants appear broader than the current API contract.** The current Function implements role-request submission (INSERT) and profile bootstrap/read; it does not expose a role-request edit endpoint. The runtime role nevertheless has UPDATE on applicant/request fields, including `requested_role` and `requested_at`. This should be reviewed and likely reduced in a future, explicitly approved grant change. No revocation was performed.

**Finding M0-03 — table-level SELECT is broader than column-level SELECT.** The runtime role can SELECT all columns and all rows from `profiles`, `role_requests`, and `user_roles` at the database privilege layer. The current API parameterizes queries and filters by the verified subject where appropriate, but RLS is disabled. Consider narrowing column-level SELECT and adding verified-subject RLS before expanding any business API. No privilege change was performed.

### 4.1 Supplementary ACL, ownership, and default-privilege inventory

A second read-only catalog pass expanded relation ACLs, column ACLs, default ACLs, and function ACLs. It confirmed:

- All sampled `public` application relations in the inventory are owned by `shwe_mong_hsat_app`.
- The runtime role has relation-level privileges only on `profiles`, `role_requests`, and `user_roles`; no runtime relation-level grants were returned for the other application tables or inspected sequences.
- The runtime's column-level INSERT/UPDATE grants are exactly those enumerated above. No column-level SELECT grants were found; SELECT is table-level.
- No PUBLIC relation ACL entries were returned for the inspected `public` and `neon_auth` relations.
- The eight inspected `neon_auth` tables (`account`, `invitation`, `jwks`, `member`, `organization`, `project_config`, `session`, `user`, and `verification`) are owned by `neon_auth`; `shwe_mong_hsat_app` has SELECT and REFERENCES with grant option on those tables. This is provisioning-owner authority, not a grant to `smh_api_runtime`.
- Default ACL entries include `neon_auth` owner defaults granting SELECT and REFERENCES with grant option to `shwe_mong_hsat_app`; `cloud_admin` defaults in `public` grant table/sequence privileges with grant option to `neon_superuser`. No default ACL entry for `smh_api_runtime` or PUBLIC was returned.
- The inspected pgcrypto functions in `public` show PostgreSQL's default PUBLIC EXECUTE ACL, owned by `cloud_admin`. These are extension functions, not the application helper. `ensure_customer_role(uuid)` remains separately ACL-restricted to the application owner and runtime role, with no PUBLIC EXECUTE entry.
- The inventory query returned 171 relation-ACL rows, 18 column-ACL rows, and 49 combined default/function ACL rows; no result set was truncated.

**Finding M0-04 — bootstrap-owner and Auth-schema grants require explicit governance.** The application/bootstrap owner has grant-option access to Neon Auth tables and membership in privileged roles as separately documented. Keep this credential out of the Function runtime, capture the provisioning authority in a reviewed runbook, and avoid broadening it. No ACL changes were performed.

**Interpretation caution:** the relation ACL query expands default owner privileges for relations whose ACL is NULL. Owner privileges in that output are not evidence of explicit GRANT statements. The findings above distinguish explicit runtime/Auth grants from owner rights and platform default ACLs.

## 5. RLS and operational boundary

The previously verified Development state remains:

- 18 public application tables.
- RLS enabled: 0.
- FORCE RLS: 0.
- Policies: 0.
- Runtime role has no BYPASSRLS and is not the application-table owner.
- Operational tables remain denied to the runtime role.

This is a deliberate fail-closed boundary. Do not add operational grants until identity propagation, API action authorization, RLS policies, and negative tests are implemented and approved.

## 6. Signed-context implementation status

The repository contains a Node HMAC signer and transaction-local GUC transport helper in `backend/neon-function/signed-context.mjs`. Its own source comment explicitly says not to use it to authorize data until the database verifier and RLS policies are installed and independently tested.

The SQL verifier remains a design contract, not executable SQL. No key table, verifier function, key provisioning, or RLS policy was found in the two committed migrations. Do not treat the signed GUC itself as trusted identity; it is forgeable by a SQL-capable role without a verified database-side MAC check.

## 7. M0 acceptance criteria still outstanding

- [ ] Capture exact role attributes, grants, object ownership, function definition/ACL, and default privileges into a reviewed provisioning artifact.
- [ ] Decide whether the excess `role_requests` UPDATE and broad table-level SELECT grants are necessary; prepare a least-privilege delta without applying it.
- [ ] Prove that the runtime role cannot access any operational table, sequence, helper, or privileged schema beyond the intended allowlist.
- [ ] Build a disposable Development child branch from committed migrations and the reviewed provisioning artifact.
- [ ] Verify migration idempotency and clean initialization without touching Production.
- [ ] Verify Function health and authenticated profile/role-request paths against that clean branch.
- [ ] Test helper invocation only through the authenticated API path and document its subject-binding limitation.
- [ ] Reconcile the signed-context design with a supported, independently verified database identity mechanism before enabling RLS-protected operational APIs.

## 8. Approval boundary

This report is evidence and planning only. It does not authorize role creation, role alteration, GRANT/REVOKE, function replacement, secret provisioning, RLS, DDL, migrations, Neon Data API/extension changes, Function configuration/deployment, Production operations, or PR merge. Any such change requires a separate explicit approval identifying the exact target and change set.
