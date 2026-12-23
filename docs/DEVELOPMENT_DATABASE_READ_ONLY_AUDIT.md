# Development Database Read-only Audit

**Date:** 2026-12-22
**Scope:** Neon Development branch only; catalog and read-only endpoint inspection.
**Project:** `steep-hill-42532956`
**Branch:** `development` (`br-cool-grass-bid0kcxw`)
**Database:** `shwe_mong_hsat`
**Repository revision inspected:** `eb19fc03084f3673efb76570d7cd6b0c1bcc772e`

No DDL, DML, grants, RLS, Auth changes, deployment, snapshot creation, Production query, or merge was performed for this audit.

## 1. Verified database baseline

- PostgreSQL 17; Development branch is a child of Production `main`.
- 18 application tables in `public`.
- Migration ledger contains versions 1 (`core_schema`) and 2 (`role_registration_requests`).
- 41 indexes inspected; all reported valid.
- 85 constraints inspected; all reported validated.
- No user-defined triggers were found on `public` tables.
- RLS enabled: 0/18 tables. FORCE RLS: 0/18. Policies: 0.
- Exact row counts: 16 business/auth tables empty; `app_settings` has its singleton row; `schema_migrations` has 2 rows. No customer, shop, rider, order, role-request, or settlement data was present in these Development application tables at inspection time.
- Project point-in-time history retention is configured for 21,600 seconds (6 hours). This provides a short PITR window, not a long-term backup policy.
- No explicit Neon snapshots were returned by the snapshot listing, and no snapshot schedule was configured. A restore rehearsal has not been performed.
- Both Development and Production `main` branch records report `protected = false`. This is a governance risk; no branch protection setting was changed.

## 2. Runtime identity and API probe

Neon Function `smhapi` has active deployment 43, Node.js 24. Its environment includes `DATABASE_URL`, `NEON_AUTH_BASE_URL`, and `NEON_AUTH_JWKS_URL`.

Read-only/live probes:
- `GET /health`: HTTP 200; database connected.
- The PR source contains `assertRuntimeIdentity(pool)`, which requires `current_user = smh_api_runtime` before routing. However, active Live Function deployment #43 predates this source hardening; the PR's current deployment notes explicitly state that the runtime identity guard is not yet deployed.
- A direct read-only database connection explicitly requested as `smh_api_runtime` returned `current_user = smh_api_runtime`, `session_user = smh_api_runtime`, no `neon_superuser` membership, and `BYPASSRLS = false`. This verifies the role itself, not the role used by Live Function #43.
- `GET /v1/me` without a token: HTTP 401.
- Unknown route: HTTP 404.
- Allowed GitHub Pages CORS preflight: HTTP 204 with the expected origin.
- Unlisted origin preflight: HTTP 403.

The live HTTP 200 proves only that deployment #43 can reach a database. It does not prove which DB role that deployment uses. The unauthenticated route/CORS probes verify only basic HTTP behavior. Live runtime identity remains unverified until the guarded source is deployed through the trusted release path and the deployed instance is checked. Authenticated Neon Auth browser flows and business authorization are also unverified.

## 3. Runtime table and column privileges — corrected interpretation

Table-level privileges for `smh_api_runtime` show SELECT on `profiles`, `user_roles`, and `role_requests`, with no broad table-level INSERT/UPDATE/DELETE grants.

A separate inspection of `information_schema.column_privileges` found the narrowly scoped column-level INSERT/UPDATE privileges required by the current profile and role-request handlers:
- `profiles`: INSERT on `user_id`, `display_name`, `phone`; UPDATE on `display_name`, `phone`, `updated_at`; SELECT on the columns used by the handlers.
- `role_requests`: INSERT on `user_id`, `requested_role`, `applicant_name`, `phone`, `shop_name`, `vehicle_note`; UPDATE on `requested_role`, `applicant_name`, `phone`, `shop_name`, `vehicle_note`, `requested_at`; SELECT on the columns used by the API.
- `user_roles`: SELECT only; no direct INSERT/UPDATE is granted to the runtime.

This is consistent with the current SQL statements in `PATCH /v1/me`, `GET /v1/me`, and `POST /v1/role-requests`. The earlier table-level-only comparison would have incorrectly suggested those writes were blocked; column-level grants resolve that apparent mismatch. Authenticated integration tests are still required to prove the full workflow, including conflict paths and defaulted columns.

**Security posture:** keep these narrow column grants; do not replace them with broad table-level write privileges. Role provisioning beyond Customer must remain unavailable to public request handlers.

## 4. Additional privilege observations

- `shwe_mong_hsat_app` owns the application tables and has broad table privileges; its role has `BYPASSRLS = true`, `CREATEROLE = true`, and `CREATEDB = true`. It must remain migration/admin-only and never be used by the Function runtime.
- `smh_api_runtime` has no `BYPASSRLS`, no superuser, no create-role/database privileges, and no membership in `neon_superuser`.
- Runtime has no USAGE/SELECT/UPDATE privilege on the two public identity sequences (`order_rider_notes_id_seq`, `order_status_events_id_seq`). Future operational API writes to those identity columns will need a deliberately designed least-privilege path.
- `public.ensure_customer_role(uuid)` is SECURITY DEFINER, owned by `shwe_mong_hsat_app`, and executable by `smh_api_runtime`. Its current body inserts only the `customer` role for the supplied profile UUID. The API passes the verified subject, but the routine itself does not enforce caller-subject equality; review this before expanding its use.
- No business RLS policy exists, so operational tables must remain unavailable to the runtime until the transaction identity context and tenant policies are implemented and tested.

## 5. Migration and schema observations

The current Development catalog contains the expected 18 tables from migrations 0001 and 0002. Important existing invariants include:
- `orders` has customer/idempotency uniqueness, total = subtotal + delivery fee, allowed payment/status checks, and COD delivery guard.
- `order_items` uses composite foreign keys to keep order/menu item shop IDs consistent.
- `riders.user_id` is nullable but unique; unlinked Rider rows cannot authenticate as Riders.
- `order_rider_notes` has independent order and rider foreign keys, but does not prove that the rider was assigned to that order.
- `settlement_marks.entity_id` is polymorphic without a foreign key to either shops or riders.
- `order_status_events` has no append-only database protection and its actor attribution is nullable.

The last three items are blocking integrity concerns before enabling rider notes, settlements, or status-event writes.

## 6. Next work — no schema change yet

1. Complete authenticated API integration tests for profile bootstrap, profile update, role request create/update, and privilege-denied paths.
2. Define transaction-local actor identity and a least-privilege database function/grant matrix for future tenant-scoped operational operations.
3. Complete the six-role authorization and shop-membership schema design.
4. Resolve assignment-episode history, rider-note linkage, and typed settlement targets.
5. Prepare Development-only migration SQL plus catalog diff, backup/PITR evidence, restore rehearsal, rollback/forward recovery, and adversarial test plan.
6. Present all DDL/GRANT/RLS changes for explicit approval before execution.

Production remains untouched. PR #14 remains Draft/Open/Unmerged pending the full readiness gates and separate explicit approval.
